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

import android.graphics.Color;
import android.graphics.SurfaceTexture;
import android.opengl.GLES20;
import android.opengl.Matrix;
import android.util.Log;
import android.view.Surface;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;
import java.util.Locale;

import javax.microedition.khronos.egl.EGLConfig;
import javax.microedition.khronos.opengles.GL10;

class VideoRenderer implements GLTextureView.Renderer, SurfaceTexture.OnFrameAvailableListener {
    private static String TAG = "VideoRender";

    static final int RESIZE_MODE_CONTAIN = 0;
    static final int RESIZE_MODE_COVER = 1;
    static final int RESIZE_MODE_STRETCH = 2;

    private static final int COLOR_MAX_VALUE = 255;

    private static final int FLOAT_SIZE_BYTES = 4;
    private static final int TRIANGLE_VERTICES_DATA_STRIDE_BYTES = 5 * FLOAT_SIZE_BYTES;
    private static final int TRIANGLE_VERTICES_DATA_POS_OFFSET = 0;
    private static final int TRIANGLE_VERTICES_DATA_UV_OFFSET = 3;
    private final float[] triangleVerticesData = {
            // X, Y, Z, U, V
            -1.0f, -1.0f, 0, 0.f, 0.f,
            1.0f, -1.0f, 0, 1.f, 0.f,
            -1.0f, 1.0f, 0, 0.f, 1.f,
            1.0f, 1.0f, 0, 1.f, 1.f,
    };

    private FloatBuffer triangleVertices;

    private final String vertexShader =
            "uniform mat4 uMVPMatrix;\n" +
                    "uniform mat4 uSTMatrix;\n" +
                    "attribute vec4 aPosition;\n" +
                    "attribute vec4 aTextureCoord;\n" +
                    "varying vec2 vTextureCoord;\n" +
                    "void main() {\n" +
                    "  gl_Position = uMVPMatrix * aPosition;\n" +
                    "  vTextureCoord = (uSTMatrix * aTextureCoord).xy;\n" +
                    "}\n";

    private final String alphaShader = "#extension GL_OES_EGL_image_external : require\n"
            + "precision mediump float;\n"
            + "varying vec2 vTextureCoord;\n"
            + "uniform samplerExternalOES sTexture;\n"
            + "varying mediump float text_alpha_out;\n"
            + "void main() {\n"
            + "  vec4 color = texture2D(sTexture, vTextureCoord);\n"
            + "  float red = %f;\n"
            + "  float green = %f;\n"
            + "  float blue = %f;\n"
            + "  float accuracy = %f;\n"
            + "  if (abs(color.r - red) <= accuracy && abs(color.g - green) <= accuracy && abs(color.b - blue) <= accuracy) {\n"
            + "      gl_FragColor = vec4(color.r, color.g, color.b, 0.0);\n"
            + "  } else {\n"
            + "      gl_FragColor = vec4(color.r, color.g, color.b, 1.0);\n"
            + "  }\n"
            + "}\n";

    private final String alphaPackedShader = "#extension GL_OES_EGL_image_external : require\n"
            + "precision mediump float;\n"
            + "varying vec2 vTextureCoord;\n"
            + "uniform samplerExternalOES sTexture;\n"
            + "varying mediump float text_alpha_out;\n"
            + "void main() {\n"
            + "  vec4 color = texture2D(sTexture, vec2(vTextureCoord.x, vTextureCoord.y / 2.0));\n"
            + "  float alpha = texture2D(sTexture, vec2(vTextureCoord.x, 0.5 + vTextureCoord.y / 2.0)).r;\n"
            + "  gl_FragColor = vec4(color.rgb, alpha);\n"
            + "}\n";

    private double accuracy = 0.95;

    private String shader = alphaShader;

    private float[] mVPMatrix = new float[16];
    private float[] sTMatrix = new float[16];
    private final float[] scale = new float[2];

    // Written from the main thread, read from the GL thread
    private volatile int resizeMode = RESIZE_MODE_CONTAIN;
    private volatile int videoWidth;
    private volatile int videoHeight;
    private volatile int surfaceWidth;
    private volatile int surfaceHeight;

    private int program;
    private int textureID;
    private int uMVPMatrixHandle;
    private int uSTMatrixHandle;
    private int aPositionHandle;
    private int aTextureHandle;

    private SurfaceTexture surface;
    private boolean updateSurface = false;
    // Whether the frames that are received belong to the current video, and whether there is one
    // to draw. Both are guarded by this object's lock.
    private boolean acceptsFrames = false;
    private boolean hasFrame = false;
    private boolean updateShader = false;

    private static int GL_TEXTURE_EXTERNAL_OES = 0x8D65;

    private OnSurfacePrepareListener onSurfacePrepareListener;

    private boolean isCustom;

    /**
     * True if the video is an alpha packed video with the left half containing the color data
     * and right half containing the alpha data
     */
    private boolean isPacked;

    private float redParam = 0.0f;
    private float greenParam = 1.0f;
    private float blueParam = 0.0f;

    VideoRenderer() {
        triangleVertices = ByteBuffer.allocateDirect(
                triangleVerticesData.length * FLOAT_SIZE_BYTES)
                .order(ByteOrder.nativeOrder()).asFloatBuffer();
        triangleVertices.put(triangleVerticesData).position(0);

        Matrix.setIdentityM(sTMatrix, 0);
    }

    @Override
    public void onDrawFrame(GL10 glUnused) {
        boolean shouldDraw;
        synchronized (this) {
            if (updateSurface) {
                surface.updateTexImage();
                surface.getTransformMatrix(sTMatrix);
                updateSurface = false;
            }
            if (updateShader) {
                initializeShader();
                updateShader = false;
            }
            shouldDraw = hasFrame;
        }
        GLES20.glClearColor(0.0f, 0.0f, 0.0f, 0.0f);
        GLES20.glClear(GLES20.GL_DEPTH_BUFFER_BIT | GLES20.GL_COLOR_BUFFER_BIT);
        if (!shouldDraw) {
            // The texture is empty or holds a frame of a video that was unloaded
            return;
        }

        // The view is composited as premultiplied alpha: colours are multiplied by the alpha of
        // the video, but the alpha itself must be written as is. Using the same factors for both
        // would square it, making semi-transparent areas more transparent than they should be.
        GLES20.glEnable(GLES20.GL_BLEND);
        GLES20.glBlendFuncSeparate(GLES20.GL_SRC_ALPHA, GLES20.GL_ONE_MINUS_SRC_ALPHA,
                GLES20.GL_ONE, GLES20.GL_ONE_MINUS_SRC_ALPHA);

        GLES20.glUseProgram(program);
        checkGlError("glUseProgram");

        GLES20.glActiveTexture(GLES20.GL_TEXTURE0);
        GLES20.glBindTexture(GL_TEXTURE_EXTERNAL_OES, textureID);

        triangleVertices.position(TRIANGLE_VERTICES_DATA_POS_OFFSET);
        GLES20.glVertexAttribPointer(aPositionHandle, 3, GLES20.GL_FLOAT, false,
                TRIANGLE_VERTICES_DATA_STRIDE_BYTES, triangleVertices);
        checkGlError("glVertexAttribPointer maPosition");
        GLES20.glEnableVertexAttribArray(aPositionHandle);
        checkGlError("glEnableVertexAttribArray aPositionHandle");

        triangleVertices.position(TRIANGLE_VERTICES_DATA_UV_OFFSET);
        GLES20.glVertexAttribPointer(aTextureHandle, 3, GLES20.GL_FLOAT, false,
                TRIANGLE_VERTICES_DATA_STRIDE_BYTES, triangleVertices);
        checkGlError("glVertexAttribPointer aTextureHandle");
        GLES20.glEnableVertexAttribArray(aTextureHandle);
        checkGlError("glEnableVertexAttribArray aTextureHandle");

        // The view always fills its container: the video is fitted into it by scaling the quad
        computeScale(resizeMode, surfaceWidth, surfaceHeight, videoWidth, videoHeight, scale);
        Matrix.setIdentityM(mVPMatrix, 0);
        Matrix.scaleM(mVPMatrix, 0, scale[0], scale[1], 1f);
        GLES20.glUniformMatrix4fv(uMVPMatrixHandle, 1, false, mVPMatrix, 0);
        GLES20.glUniformMatrix4fv(uSTMatrixHandle, 1, false, sTMatrix, 0);

        GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4);
        checkGlError("glDrawArrays");

        GLES20.glFinish();
    }

    @Override
    public void onSurfaceDestroyed(GL10 gl) {
      GLES20.glDeleteProgram(program);
      GLES20.glDeleteTextures(1, new int[]{textureID}, 0);
    }

    @Override
    public void onSurfaceChanged(GL10 glUnused, int width, int height) {
        GLES20.glViewport(0, 0, width, height);
        surfaceWidth = width;
        surfaceHeight = height;
    }

    /**
     * Computes how much the full-surface quad has to be scaled on each axis for a video of the
     * given size to be fitted into a surface of the given size. Values above 1 mean the video
     * overflows the surface on that axis and is cropped, values below 1 mean it is letterboxed.
     */
    static void computeScale(int resizeMode, int surfaceWidth, int surfaceHeight,
                             int videoWidth, int videoHeight, float[] outScale) {
        outScale[0] = 1f;
        outScale[1] = 1f;
        if (resizeMode == RESIZE_MODE_STRETCH || surfaceWidth <= 0 || surfaceHeight <= 0
                || videoWidth <= 0 || videoHeight <= 0) {
            return;
        }
        float surfaceAspect = (float) surfaceWidth / surfaceHeight;
        float videoAspect = (float) videoWidth / videoHeight;
        boolean videoIsWider = videoAspect > surfaceAspect;
        // "contain" shrinks the axis on which the video would overflow,
        // "cover" grows the axis on which the video would leave empty space.
        if (videoIsWider == (resizeMode == RESIZE_MODE_CONTAIN)) {
            outScale[1] = surfaceAspect / videoAspect;
        } else {
            outScale[0] = videoAspect / surfaceAspect;
        }
    }

    @Override
    public void onSurfaceCreated(GL10 glUnused, EGLConfig config) {
        if (!initializeShader()) {
            return;
        }
        prepareSurface();
    }

    public boolean initializeShader() {
        program = createProgram(vertexShader, this.resolveShader());
        if (program == 0) {
            return false;
        }
        aPositionHandle = GLES20.glGetAttribLocation(program, "aPosition");
        checkGlError("glGetAttribLocation aPosition");
        if (aPositionHandle == -1) {
            throw new RuntimeException("Could not get attrib location for aPosition");
        }
        aTextureHandle = GLES20.glGetAttribLocation(program, "aTextureCoord");
        checkGlError("glGetAttribLocation aTextureCoord");
        if (aTextureHandle == -1) {
            throw new RuntimeException("Could not get attrib location for aTextureCoord");
        }

        uMVPMatrixHandle = GLES20.glGetUniformLocation(program, "uMVPMatrix");
        checkGlError("glGetUniformLocation uMVPMatrix");
        if (uMVPMatrixHandle == -1) {
            throw new RuntimeException("Could not get attrib location for uMVPMatrix");
        }

        uSTMatrixHandle = GLES20.glGetUniformLocation(program, "uSTMatrix");
        checkGlError("glGetUniformLocation uSTMatrix");
        if (uSTMatrixHandle == -1) {
            throw new RuntimeException("Could not get attrib location for uSTMatrix");
        }
        return true;
    }

    private void prepareSurface() {
        int[] textures = new int[1];
        GLES20.glGenTextures(1, textures, 0);

        textureID = textures[0];
        GLES20.glBindTexture(GL_TEXTURE_EXTERNAL_OES, textureID);
        checkGlError("glBindTexture textureID");

        GLES20.glTexParameterf(GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MIN_FILTER,
                GLES20.GL_NEAREST);
        GLES20.glTexParameterf(GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MAG_FILTER,
                GLES20.GL_LINEAR);

        SurfaceTexture surfaceTexture = new SurfaceTexture(textureID);
        synchronized (this) {
            // Done before the surface is handed over, not to miss a frame that is drawn right away
            surface = surfaceTexture;
            updateSurface = false;
            hasFrame = false;
        }
        surfaceTexture.setOnFrameAvailableListener(this);
        onSurfacePrepareListener.surfacePrepared(new Surface(surfaceTexture));
    }

    synchronized public void onFrameAvailable(SurfaceTexture surface) {
        if (surface != this.surface) {
            return;
        }
        updateSurface = true;
        if (acceptsFrames) {
            hasFrame = true;
        }
    }

    /**
     * Must be called when a video is loaded, before it draws anything.
     */
    synchronized void onVideoLoaded() {
        acceptsFrames = true;
    }

    /**
     * Clears the view until another video is loaded. Frames of the previous video that are still
     * on their way are ignored.
     */
    synchronized void clearVideo() {
        acceptsFrames = false;
        hasFrame = false;
        videoWidth = 0;
        videoHeight = 0;
    }

    synchronized boolean hasFrame() {
        return hasFrame;
    }

    synchronized public void refreshShader() {
        updateShader = true;
    }

    private int loadShader(int shaderType, String source) {
        int shader = GLES20.glCreateShader(shaderType);
        if (shader != 0) {
            GLES20.glShaderSource(shader, source);
            GLES20.glCompileShader(shader);
            int[] compiled = new int[1];
            GLES20.glGetShaderiv(shader, GLES20.GL_COMPILE_STATUS, compiled, 0);
            if (compiled[0] == 0) {
                Log.e(TAG, "Could not compile shader " + shaderType + ":");
                Log.e(TAG, GLES20.glGetShaderInfoLog(shader));
                GLES20.glDeleteShader(shader);
                shader = 0;
            }
        }
        return shader;
    }

    private int createProgram(String vertexSource, String fragmentSource) {
        int vertexShader = loadShader(GLES20.GL_VERTEX_SHADER, vertexSource);
        if (vertexShader == 0) {
            return 0;
        }
        int pixelShader = loadShader(GLES20.GL_FRAGMENT_SHADER, fragmentSource);
        if (pixelShader == 0) {
            return 0;
        }

        int program = GLES20.glCreateProgram();
        if (program != 0) {
            GLES20.glAttachShader(program, vertexShader);
            checkGlError("glAttachShader");
            GLES20.glAttachShader(program, pixelShader);
            checkGlError("glAttachShader");
            GLES20.glLinkProgram(program);
            int[] linkStatus = new int[1];
            GLES20.glGetProgramiv(program, GLES20.GL_LINK_STATUS, linkStatus, 0);
            if (linkStatus[0] != GLES20.GL_TRUE) {
                Log.e(TAG, "Could not link program: ");
                Log.e(TAG, GLES20.glGetProgramInfoLog(program));
                GLES20.glDeleteProgram(program);
                program = 0;
            }
        }
        return program;
    }

    void setAlphaColor(int color) {
        redParam = (float) Color.red(color) / COLOR_MAX_VALUE;
        greenParam = (float) Color.green(color) / COLOR_MAX_VALUE;
        blueParam = (float) Color.blue(color) / COLOR_MAX_VALUE;
    }

    void setCustomShader(String customShader) {
        isCustom = true;
        shader = customShader;
    }

    void setPacked(boolean isPacked) {
        this.isPacked = isPacked;
    }

    void setResizeMode(int resizeMode) {
        this.resizeMode = resizeMode;
    }

    /**
     * Sets the size of the video as it is displayed (i.e. without the alpha mask of packed videos).
     */
    void setVideoSize(int width, int height) {
        this.videoWidth = width;
        this.videoHeight = height;
    }

    int getVideoWidth() {
        return videoWidth;
    }

    int getVideoHeight() {
        return videoHeight;
    }

    void setAccuracy(double accuracy) {
        if (accuracy > 1.0) {
            accuracy = 1.0;
        } else if (accuracy < 0.0) {
            accuracy = 0.0;
        }
        this.accuracy = accuracy;
    }

    public double getAccuracy() {
        return accuracy;
    }

    private String resolveShader() {
        return isCustom ? shader : isPacked ?
                alphaPackedShader : String.format(Locale.ENGLISH, alphaShader,
                redParam, greenParam, blueParam, 1 - accuracy);
    }

    private void checkGlError(String op) {
        int error;
        if ((error = GLES20.glGetError()) != GLES20.GL_NO_ERROR) {
            Log.e(TAG, op + ": glError " + error);
            throw new RuntimeException(op + ": glError " + error);
        }
    }

    void setOnSurfacePrepareListener(OnSurfacePrepareListener onSurfacePrepareListener) {
        this.onSurfacePrepareListener = onSurfacePrepareListener;
    }

    interface OnSurfacePrepareListener {
        void surfacePrepared(Surface surface);
    }

}
