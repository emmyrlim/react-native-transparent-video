/*
 * Copyright 2017 Pavel Semak
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package com.transparentvideo;

import android.annotation.SuppressLint;
import android.annotation.TargetApi;
import android.content.Context;
import android.content.res.AssetFileDescriptor;
import android.content.res.TypedArray;
import android.graphics.Color;
import android.media.MediaDataSource;
import android.media.MediaPlayer;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.AttributeSet;
import android.util.Log;
import android.view.Surface;

import java.io.FileDescriptor;
import java.io.IOException;
import java.util.Map;

@SuppressLint("ViewConstructor")
public class AlphaMovieView extends GLTextureView {

    public static final int RESIZE_MODE_CONTAIN = VideoRenderer.RESIZE_MODE_CONTAIN;
    public static final int RESIZE_MODE_COVER = VideoRenderer.RESIZE_MODE_COVER;
    public static final int RESIZE_MODE_STRETCH = VideoRenderer.RESIZE_MODE_STRETCH;

    private static final int GL_CONTEXT_VERSION = 2;

    private static final int NOT_DEFINED = -1;
    private static final int NOT_DEFINED_COLOR = 0;
    private static final int TIME_DETECTION_INTERVAL_MS = 100;
    private static final int DEFAULT_PROGRESS_INTERVAL_MS = 250;
    // How far from its end a video that ended is sought to draw its last frame again
    private static final int LAST_FRAME_OFFSET_MS = 100;
    private static final int LAST_FRAME_TIMEOUT_MS = 500;

    private static final String TAG = "AlphaMovieView";

    VideoRenderer renderer;
    private MediaPlayer mediaPlayer;

    private PlayerListener playerListener;
    private OnVideoStartedListener onVideoStartedListener;
    private OnVideoEndedListener onVideoEndedListener;

    private boolean isSurfaceCreated;

    private float accuracy;
    private int alphaColor;
    private boolean isPacked;
    // When loopStartMs >= 0 and loopEndMs == -1, the video will jump back to loopStartMs
    // once it reaches the end of the video.
    private long loopStartMs; // -1 means no specific loop points will be set
    private long loopEndMs;
    // This should be populated with a MediaPlayer.SEEK_* constant
    // Only for API 26 and above
    private int loopSeekingMethod = 0;
    private String shader;

    // Desired playback settings. They are kept here and (re)applied to the MediaPlayer whenever
    // it becomes ready, because MediaPlayer forgets most of them on reset().
    private boolean looping = true;
    private boolean userPaused;
    private boolean hostPaused;
    private boolean isOffscreen;
    private boolean muted;
    private float volume = 1f;
    private float rate = 1f;
    private int progressIntervalMs = DEFAULT_PROGRESS_INTERVAL_MS;

    private boolean hasEnded;
    private boolean wasPlaying;
    private int pendingSeekMs = NOT_DEFINED;
    private int durationMs;

    private PlayerState state = PlayerState.IDLE;

    final Handler handler = new Handler(Looper.getMainLooper());

    final Runnable timeDetector = new Runnable() {
        public void run() {
            if (state != PlayerState.STARTED || !hasLoopSection()) {
                return;
            }
            try {
                int currentTimeMs = mediaPlayer.getCurrentPosition();
                if (currentTimeMs >= loopEndMs) {
                    seekToLoopStart();
                }
            } catch (IllegalStateException exception) {
                Log.e(TAG, "Time detector error: " + exception.getMessage());
            }
            handler.postDelayed(this, TIME_DETECTION_INTERVAL_MS);
        }
    };

    final Runnable progressReporter = new Runnable() {
        public void run() {
            if (state != PlayerState.STARTED || progressIntervalMs <= 0) {
                return;
            }
            notifyProgress();
            handler.postDelayed(this, progressIntervalMs);
        }
    };

    final Runnable lastFrameFallback = new Runnable() {
        public void run() {
            if (state != PlayerState.COMPLETED || !hasEnded || renderer.hasFrame()) {
                return;
            }
            // There was no frame that close to the end, for example because the audio is longer
            // than the video: settle for the last key frame
            try {
                mediaPlayer.seekTo(durationMs);
            } catch (IllegalStateException e) {
                Log.w(TAG, "Could not draw the last frame: " + e.getMessage());
            }
        }
    };

    public AlphaMovieView(Context context, AttributeSet attrs) {
        super(context, attrs);

        if (!isInEditMode()) {
            init(attrs);
        }
    }

    private void init(AttributeSet attrs) {
        setEGLContextClientVersion(GL_CONTEXT_VERSION);
        setEGLConfigChooser(8, 8, 8, 8, 16, 0);

        initMediaPlayer();

        renderer = new VideoRenderer();

        obtainRendererOptions(attrs);

        this.addOnSurfacePrepareListener();
        setRenderer(renderer);

        bringToFront();
        setPreserveEGLContextOnPause(true);
        setOpaque(false);
    }

    private void initMediaPlayer() {
        mediaPlayer = new MediaPlayer();
        mediaPlayer.setScreenOnWhilePlaying(true);
        mediaPlayer.setOnPreparedListener(new MediaPlayer.OnPreparedListener() {
            @Override
            public void onPrepared(MediaPlayer mp) {
                onPlayerPrepared(mp);
            }
        });
        mediaPlayer.setOnVideoSizeChangedListener(new MediaPlayer.OnVideoSizeChangedListener() {
            @Override
            public void onVideoSizeChanged(MediaPlayer mp, int width, int height) {
                updateVideoSize(width, height);
            }
        });
        mediaPlayer.setOnCompletionListener(new MediaPlayer.OnCompletionListener() {
            @Override
            public void onCompletion(MediaPlayer mp) {
                onPlayerCompleted();
            }
        });
        mediaPlayer.setOnErrorListener(new MediaPlayer.OnErrorListener() {
            @Override
            public boolean onError(MediaPlayer mp, int what, int extra) {
                fail("MediaPlayer error (what=" + what + ", extra=" + extra + ")", what, extra);
                return true;
            }
        });
    }

    private void obtainRendererOptions(AttributeSet attrs) {
        TypedArray arr = getContext().obtainStyledAttributes(attrs, R.styleable.AlphaMovieView);
        this.accuracy = arr.getFloat(R.styleable.AlphaMovieView_accuracy, 0.95f);
        this.alphaColor = arr.getColor(R.styleable.AlphaMovieView_alphaColor, Color.argb(1, 0, 255, 0));
        this.isPacked = arr.getBoolean(R.styleable.AlphaMovieView_packed, false);
        this.loopStartMs = arr.getInteger(R.styleable.AlphaMovieView_loopStartMs, -1);
        this.loopEndMs = arr.getInteger(R.styleable.AlphaMovieView_loopEndMs, -1);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            this.loopSeekingMethod = arr.getInteger(R.styleable.AlphaMovieView_loopSeekingMethod, MediaPlayer.SEEK_CLOSEST_SYNC);
        } else {
            this.loopSeekingMethod = 0;
        }
        this.shader = arr.getString(R.styleable.AlphaMovieView_shader);
        arr.recycle();
        updateRendererOptions();
    }

    private void updateRendererOptions() {
        renderer.setPacked(isPacked);
        if (alphaColor != NOT_DEFINED_COLOR) {
            renderer.setAlphaColor(alphaColor);
        }
        if (shader != null) {
            renderer.setCustomShader(shader);
        }
        if (accuracy != NOT_DEFINED) {
            renderer.setAccuracy(accuracy);
        }
    }

    private void addOnSurfacePrepareListener() {
        renderer.setOnSurfacePrepareListener(new VideoRenderer.OnSurfacePrepareListener() {
            @Override
            public void surfacePrepared(final Surface surface) {
                // Called on the GL thread. The MediaPlayer is only ever touched on the main thread.
                handler.post(new Runnable() {
                    @Override
                    public void run() {
                        onSurfaceReady(surface);
                    }
                });
            }
        });
    }

    private void onSurfaceReady(Surface surface) {
        if (state == PlayerState.RELEASED) {
            surface.release();
            return;
        }
        try {
            mediaPlayer.setSurface(surface);
            isSurfaceCreated = true;
        } catch (IllegalStateException e) {
            Log.e(TAG, "Could not attach the video surface: " + e.getMessage(), e);
        }
        surface.release();
        if (state == PlayerState.INITIALIZED) {
            prepareIfReady();
        } else if (isPrepared() && state != PlayerState.STARTED) {
            // The surface was created again (the view was detached and attached back). A player
            // that is not playing does not draw on it by itself, seeking makes it draw a frame.
            if (hasEnded) {
                handler.removeCallbacks(lastFrameFallback);
                seekPlayer(Math.max(durationMs - LAST_FRAME_OFFSET_MS, 0));
                handler.postDelayed(lastFrameFallback, LAST_FRAME_TIMEOUT_MS);
            } else {
                seekPlayer(mediaPlayer.getCurrentPosition());
            }
        }
    }

    // region Data source

    private interface DataSourceSetter {
        void setDataSource(MediaPlayer mediaPlayer) throws IOException;
    }

    private void openDataSource(DataSourceSetter setter) {
        if (state == PlayerState.RELEASED) {
            return;
        }
        reset();
        try {
            setter.setDataSource(mediaPlayer);
        } catch (IOException | RuntimeException e) {
            fail("Could not open the video source: " + e.getMessage(), 0, 0);
            return;
        }
        state = PlayerState.INITIALIZED;
        prepareIfReady();
    }

    private void prepareIfReady() {
        if (state != PlayerState.INITIALIZED || !isSurfaceCreated) {
            return;
        }
        try {
            state = PlayerState.PREPARING;
            mediaPlayer.prepareAsync();
        } catch (Exception e) {
            fail("Could not prepare the video: " + e.getMessage(), 0, 0);
        }
    }

    public void setVideoFromAssets(final String assetsFileName) {
        openDataSource(new DataSourceSetter() {
            @Override
            public void setDataSource(MediaPlayer mediaPlayer) throws IOException {
                AssetFileDescriptor afd = getContext().getAssets().openFd(assetsFileName);
                try {
                    mediaPlayer.setDataSource(afd.getFileDescriptor(), afd.getStartOffset(), afd.getLength());
                } finally {
                    afd.close();
                }
            }
        });
    }

    public void setVideoFromAssets(String assetsFileName, boolean isPacked) {
        setPacked(isPacked);
        setVideoFromAssets(assetsFileName);
    }

    public void setVideoByUrl(final String url) {
        openDataSource(new DataSourceSetter() {
            @Override
            public void setDataSource(MediaPlayer mediaPlayer) throws IOException {
                mediaPlayer.setDataSource(url);
            }
        });
    }

    public void setVideoFromResourceId(final Context context, final int resId) {
        openDataSource(new DataSourceSetter() {
            @Override
            public void setDataSource(MediaPlayer mediaPlayer) throws IOException {
                AssetFileDescriptor afd = context.getResources().openRawResourceFd(resId);
                if (afd == null) {
                    throw new IOException("Resource " + resId + " cannot be opened (is it compressed?)");
                }
                try {
                    mediaPlayer.setDataSource(afd.getFileDescriptor(), afd.getStartOffset(), afd.getLength());
                } finally {
                    afd.close();
                }
            }
        });
    }

    public void setVideoFromFile(final FileDescriptor fileDescriptor) {
        openDataSource(new DataSourceSetter() {
            @Override
            public void setDataSource(MediaPlayer mediaPlayer) throws IOException {
                mediaPlayer.setDataSource(fileDescriptor);
            }
        });
    }

    public void setVideoFromFile(final FileDescriptor fileDescriptor, final int startOffset, final int endOffset) {
        openDataSource(new DataSourceSetter() {
            @Override
            public void setDataSource(MediaPlayer mediaPlayer) throws IOException {
                mediaPlayer.setDataSource(fileDescriptor, startOffset, endOffset);
            }
        });
    }

    @TargetApi(23)
    public void setVideoFromMediaDataSource(final MediaDataSource mediaDataSource) {
        openDataSource(new DataSourceSetter() {
            @Override
            public void setDataSource(MediaPlayer mediaPlayer) {
                mediaPlayer.setDataSource(mediaDataSource);
            }
        });
    }

    public void setVideoFromUri(Context context, Uri uri) {
        setVideoFromUri(context, uri, null);
    }

    public void setVideoFromUri(final Context context, final Uri uri, final Map<String, String> headers) {
        openDataSource(new DataSourceSetter() {
            @Override
            public void setDataSource(MediaPlayer mediaPlayer) throws IOException {
                mediaPlayer.setDataSource(context, uri, headers);
            }
        });
    }

    // endregion

    // region MediaPlayer callbacks

    private void onPlayerPrepared(MediaPlayer mp) {
        if (state != PlayerState.PREPARING) {
            return;
        }
        state = PlayerState.PREPARED;
        durationMs = Math.max(mp.getDuration(), 0);
        renderer.onVideoLoaded();
        applyLooping();
        applyVolume();
        updateVideoSize(mp.getVideoWidth(), mp.getVideoHeight());

        boolean hasSought = pendingSeekMs != NOT_DEFINED;
        if (hasSought) {
            int target = pendingSeekMs;
            pendingSeekMs = NOT_DEFINED;
            seekPlayer(target);
        }
        if (playerListener != null) {
            playerListener.onLoad(durationMs, renderer.getVideoWidth(), renderer.getVideoHeight());
        }
        if (shouldPlay()) {
            startPlayer();
        } else if (!hasSought) {
            // A prepared player draws nothing until it starts: seeking shows its first frame
            seekPlayer(0);
        }
    }

    private void onPlayerCompleted() {
        if (state == PlayerState.ERROR || state == PlayerState.RELEASED
                || state == PlayerState.COMPLETED) {
            return;
        }
        if (onVideoEndedListener != null) {
            onVideoEndedListener.onVideoEnded();
        }
        if (looping && loopStartMs >= 0 && loopEndMs == -1) {
            // Loop from a custom start point up to the end of the video
            try {
                seekToLoopStart();
                mediaPlayer.start();
            } catch (IllegalStateException e) {
                fail("Could not loop the video: " + e.getMessage(), 0, 0);
            }
            return;
        }
        state = PlayerState.COMPLETED;
        hasEnded = true;
        stopTimers();
        notifyProgress();
        notifyPlaybackState();
        if (playerListener != null) {
            playerListener.onEnd();
        }
    }

    private void updateVideoSize(int videoWidth, int videoHeight) {
        if (videoWidth <= 0 || videoHeight <= 0) {
            return;
        }
        // Packed videos contain the colour data in the top half and the alpha mask in the bottom
        // half, so what is displayed is only half as tall as the encoded video.
        renderer.setVideoSize(videoWidth, isPacked ? videoHeight / 2 : videoHeight);
    }

    private void fail(String message, int what, int extra) {
        Log.e(TAG, message);
        // A failure is often followed by others, caused by calls made before it was known
        if (state == PlayerState.RELEASED || state == PlayerState.ERROR) {
            return;
        }
        state = PlayerState.ERROR;
        stopTimers();
        notifyPlaybackState();
        if (playerListener != null) {
            playerListener.onError(message, what, extra);
        }
    }

    /**
     * Must be called whenever the player starts or stops playing.
     */
    private void notifyPlaybackState() {
        boolean isPlaying = isPlaying();
        if (isPlaying == wasPlaying) {
            return;
        }
        wasPlaying = isPlaying;
        if (playerListener != null) {
            playerListener.onPlaybackStateChange(isPlaying);
        }
    }

    private void notifyProgress() {
        if (playerListener == null) {
            return;
        }
        try {
            playerListener.onProgress(mediaPlayer.getCurrentPosition(), durationMs);
        } catch (IllegalStateException e) {
            Log.w(TAG, "Could not read the playback position: " + e.getMessage());
        }
    }

    // endregion

    // region Playback settings

    public void setPacked(boolean isPacked) {
        this.isPacked = isPacked;
        updateRendererOptions();
        renderer.refreshShader();
        if (isPrepared()) {
            updateVideoSize(mediaPlayer.getVideoWidth(), mediaPlayer.getVideoHeight());
        }
    }

    /**
     * Sets how the video is fitted into the view: one of {@link #RESIZE_MODE_CONTAIN},
     * {@link #RESIZE_MODE_COVER} or {@link #RESIZE_MODE_STRETCH}.
     */
    public void setResizeMode(int resizeMode) {
        renderer.setResizeMode(resizeMode);
    }

    private boolean hasLoopSection() {
        return looping && loopStartMs >= 0 && loopEndMs >= 0;
    }

    private void seekToLoopStart() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            mediaPlayer.seekTo(loopStartMs, loopSeekingMethod);
        } else {
            mediaPlayer.seekTo((int) loopStartMs);
        }
    }

    // Sets the start point of a loop. If >= 0, will override any setting set via mediaPlayer.setLooping
    public void setLoopStartMs(long startMs) {
        this.loopStartMs = startMs;
        applyLooping();
    }

    // Sets the end point of a loop. If >= 0, will override any setting set via mediaPlayer.setLooping
    public void setLoopEndMs(long endMs) {
        this.loopEndMs = endMs;
        applyLooping();
        if (state == PlayerState.STARTED) {
            startTimers();
        }
    }

    public void setLooping(boolean looping) {
        this.looping = looping;
        applyLooping();
        if (looping && hasEnded && state == PlayerState.COMPLETED) {
            // The video already played to its end: enabling looping starts it over, right away
            // or once it is no longer paused
            hasEnded = false;
            seekPlayer(0);
            if (shouldPlay()) {
                startPlayer();
            }
        } else if (state == PlayerState.STARTED) {
            startTimers();
        }
    }

    public boolean isLooping() {
        return looping;
    }

    private void applyLooping() {
        if (!canConfigure()) {
            return;
        }
        // MediaPlayer's built in looping is disabled if a manual loop section is specified
        boolean nativeLooping = looping && loopStartMs < 0 && loopEndMs < 0;
        try {
            mediaPlayer.setLooping(nativeLooping);
        } catch (IllegalStateException e) {
            Log.w(TAG, "Could not update looping: " + e.getMessage());
        }
    }

    public void setMuted(boolean muted) {
        this.muted = muted;
        applyVolume();
    }

    public void setVolume(float volume) {
        this.volume = Math.max(0f, Math.min(1f, volume));
        applyVolume();
    }

    private void applyVolume() {
        if (!canConfigure()) {
            return;
        }
        float value = muted ? 0f : volume;
        try {
            mediaPlayer.setVolume(value, value);
        } catch (IllegalStateException e) {
            Log.w(TAG, "Could not update volume: " + e.getMessage());
        }
    }

    /**
     * Sets the playback speed (1.0 is normal speed). Only supported on API 23 and above, it is
     * ignored on older versions.
     */
    public void setRate(float rate) {
        this.rate = rate > 0f ? rate : 1f;
        applyRate();
    }

    private void applyRate() {
        // Setting a speed on a MediaPlayer that is not playing would start it, so the rate is
        // only ever applied while playing. startPlayer() applies it again on every start.
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M || state != PlayerState.STARTED) {
            return;
        }
        try {
            mediaPlayer.setPlaybackParams(mediaPlayer.getPlaybackParams().setSpeed(rate));
        } catch (IllegalStateException | IllegalArgumentException e) {
            Log.w(TAG, "Could not update the playback rate: " + e.getMessage());
        }
    }

    /**
     * Sets how often {@link PlayerListener#onProgress} is called while playing. 0 disables it.
     */
    public void setProgressUpdateInterval(int intervalMs) {
        this.progressIntervalMs = Math.max(intervalMs, 0);
        if (state == PlayerState.STARTED) {
            startTimers();
        }
    }

    /**
     * Pauses or resumes the video. Unlike {@link #onPause()}, this is the state requested by the
     * user and it is remembered until changed: a paused video stays paused once loaded and when
     * the app comes back to the foreground.
     */
    public void setPaused(boolean paused) {
        userPaused = paused;
        if (paused) {
            pausePlayer();
        } else if (shouldPlay() && !hasEnded) {
            startPlayer();
        }
    }

    public boolean isPausedByUser() {
        return userPaused;
    }

    /**
     * Pauses the video while nobody can see it. It does not change whether it is paused by the
     * user: the video resumes when it is visible again, unless it was paused in the meantime.
     */
    public void setOffscreen(boolean isOffscreen) {
        if (this.isOffscreen == isOffscreen) {
            return;
        }
        this.isOffscreen = isOffscreen;
        if (isOffscreen) {
            pausePlayer();
        } else if (shouldPlay() && !hasEnded) {
            startPlayer();
        }
    }

    // endregion

    // region Lifecycle

    /**
     * Must be called when the host activity resumes.
     */
    @Override
    public void onResume() {
        super.onResume();
        hostPaused = false;
        if (shouldPlay() && !hasEnded) {
            startPlayer();
        }
    }

    /**
     * Must be called when the host activity pauses.
     */
    @Override
    public void onPause() {
        hostPaused = true;
        pausePlayer();
        super.onPause();
    }

    /**
     * Releases the player. The view cannot be used afterwards.
     */
    protected void cleanup() {
        release();
    }

    // endregion

    // region Playback control

    private boolean shouldPlay() {
        return !userPaused && !hostPaused && !isOffscreen;
    }

    private boolean isPrepared() {
        return state == PlayerState.PREPARED || state == PlayerState.STARTED
                || state == PlayerState.PAUSED || state == PlayerState.COMPLETED;
    }

    private boolean canConfigure() {
        return mediaPlayer != null && state != PlayerState.ERROR && state != PlayerState.RELEASED;
    }

    private void startTimers() {
        stopTimers();
        if (hasLoopSection()) {
            handler.postDelayed(timeDetector, TIME_DETECTION_INTERVAL_MS);
        }
        if (progressIntervalMs > 0 && playerListener != null) {
            handler.postDelayed(progressReporter, progressIntervalMs);
        }
    }

    private void stopTimers() {
        handler.removeCallbacks(timeDetector);
        handler.removeCallbacks(progressReporter);
        handler.removeCallbacks(lastFrameFallback);
    }

    private void startPlayer() {
        if (state != PlayerState.PREPARED && state != PlayerState.PAUSED
                && state != PlayerState.COMPLETED) {
            return;
        }
        boolean isFirstStart = state == PlayerState.PREPARED;
        if (hasEnded) {
            // The player may have been moved off its end to draw its last frame again
            seekPlayer(0);
        }
        try {
            mediaPlayer.start();
        } catch (IllegalStateException e) {
            fail("Could not start the video: " + e.getMessage(), 0, 0);
            return;
        }
        state = PlayerState.STARTED;
        hasEnded = false;
        applyRate();
        startTimers();
        notifyPlaybackState();
        if (isFirstStart && onVideoStartedListener != null) {
            onVideoStartedListener.onVideoStarted();
        }
    }

    private void pausePlayer() {
        if (state != PlayerState.STARTED) {
            return;
        }
        stopTimers();
        try {
            mediaPlayer.pause();
        } catch (IllegalStateException e) {
            Log.w(TAG, "Could not pause the video: " + e.getMessage());
        }
        state = PlayerState.PAUSED;
        notifyPlaybackState();
    }

    private void seekPlayer(int msec) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                mediaPlayer.seekTo(msec, MediaPlayer.SEEK_CLOSEST);
            } else {
                mediaPlayer.seekTo(msec);
            }
        } catch (IllegalStateException | IllegalArgumentException e) {
            Log.w(TAG, "Could not seek: " + e.getMessage());
        }
    }

    /**
     * Starts or resumes playback. Equivalent to {@code setPaused(false)}, except that a video
     * that already played to its end is started over.
     */
    public void start() {
        userPaused = false;
        if (hasEnded) {
            // Done now for the video to play later if it cannot yet, for example off-screen
            hasEnded = false;
            seekPlayer(0);
        }
        if (shouldPlay()) {
            startPlayer();
        }
    }

    public void pause() {
        setPaused(true);
    }

    /**
     * Stops playback and unloads the current video.
     */
    public void stop() {
        reset();
    }

    public void reset() {
        if (mediaPlayer == null || state == PlayerState.RELEASED) {
            return;
        }
        stopTimers();
        mediaPlayer.reset();
        renderer.clearVideo();
        state = PlayerState.IDLE;
        notifyPlaybackState();
        hasEnded = false;
        pendingSeekMs = NOT_DEFINED;
        durationMs = 0;
    }

    public void release() {
        stopTimers();
        if (mediaPlayer != null && state != PlayerState.RELEASED) {
            mediaPlayer.release();
        }
        state = PlayerState.RELEASED;
    }

    public PlayerState getState() {
        return state;
    }

    public boolean isPlaying() {
        return state == PlayerState.STARTED;
    }

    public boolean isPaused() {
        return state == PlayerState.PAUSED;
    }

    public boolean isStopped() {
        return state == PlayerState.IDLE;
    }

    public boolean isReleased() {
        return state == PlayerState.RELEASED;
    }

    /**
     * Seeks to the given position. If the video is not loaded yet, the seek is applied as soon as
     * it is. Seeking a video that already played to its end resumes playback, unless it is paused.
     */
    public void seekTo(int msec) {
        int target = Math.max(msec, 0);
        if (!isPrepared()) {
            if (state != PlayerState.RELEASED && state != PlayerState.ERROR) {
                pendingSeekMs = target;
            }
            return;
        }
        seekPlayer(target);
        if (hasEnded) {
            hasEnded = false;
            if (shouldPlay()) {
                startPlayer();
            }
        }
    }

    public int getCurrentPosition() {
        return isPrepared() ? mediaPlayer.getCurrentPosition() : 0;
    }

    public int getDuration() {
        return durationMs;
    }

    public void setScreenOnWhilePlaying(boolean screenOn) {
        if (canConfigure()) {
            mediaPlayer.setScreenOnWhilePlaying(screenOn);
        }
    }

    public void setPlayerListener(PlayerListener playerListener) {
        this.playerListener = playerListener;
    }

    public void setOnVideoStartedListener(OnVideoStartedListener onVideoStartedListener) {
        this.onVideoStartedListener = onVideoStartedListener;
    }

    public void setOnVideoEndedListener(OnVideoEndedListener onVideoEndedListener) {
        this.onVideoEndedListener = onVideoEndedListener;
    }

    public void setOnSeekCompleteListener(MediaPlayer.OnSeekCompleteListener onSeekCompleteListener) {
        mediaPlayer.setOnSeekCompleteListener(onSeekCompleteListener);
    }

    public void setLoopSeekingMethod(int loopSeekingMethod) {
        this.loopSeekingMethod = loopSeekingMethod;
    }

    public int getLoopSeekingMethod() {
        return this.loopSeekingMethod;
    }

    public MediaPlayer getMediaPlayer() {
        return mediaPlayer;
    }

    // endregion

    public interface PlayerListener {
        /**
         * The video is loaded and ready to play. The size is the size of the displayed video,
         * which for packed videos is half as tall as the encoded one.
         */
        void onLoad(int durationMs, int videoWidth, int videoHeight);

        void onProgress(int currentTimeMs, int durationMs);

        /**
         * The video started or stopped playing, whatever the reason.
         */
        void onPlaybackStateChange(boolean isPlaying);

        /**
         * The video played to its end. Not called while looping.
         */
        void onEnd();

        void onError(String message, int what, int extra);
    }

    public interface OnVideoStartedListener {
        void onVideoStarted();
    }

    public interface OnVideoEndedListener {
        void onVideoEnded();
    }

    public enum PlayerState {
        IDLE, INITIALIZED, PREPARING, PREPARED, STARTED, PAUSED, COMPLETED, ERROR, RELEASED
    }
}
