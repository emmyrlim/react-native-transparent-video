package com.transparentvideo;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import androidx.annotation.MainThread;
import androidx.annotation.Nullable;
import androidx.annotation.WorkerThread;

import com.facebook.react.modules.network.OkHttpClientProvider;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.UnsupportedEncodingException;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

import okhttp3.OkHttpClient;
import okhttp3.Response;
import okhttp3.ResponseBody;

/**
 * Keeps remote videos on the device, in the cache directory of the app, so that they are only
 * downloaded once. Videos are downloaded entirely before they are played.
 *
 * <p>The videos that were not used for the longest time are deleted when they take too much space.
 */
final class VideoCache {

  interface Listener {
    void onVideoReady(File file);

    void onVideoError(String message);
  }

  /** A video that is being waited for. */
  final class Request {
    private final Listener listener;
    private final Download download;

    private Request(Listener listener, Download download) {
      this.listener = listener;
      this.download = download;
    }

    /**
     * Stops waiting. The download is given up if nothing else needs it and its turn has not come,
     * for example when scrolling quickly through a list. Otherwise it ends up in the cache.
     */
    @MainThread
    void cancel() {
      download.requests.remove(this);
      if (download.requests.isEmpty() && executor.remove(download.task)) {
        downloads.remove(download.file.getName());
      }
    }
  }

  private static final class Download {
    final File file;
    final List<Request> requests = new ArrayList<>();
    Runnable task;

    Download(File file) {
      this.file = file;
    }
  }

  private static final long MAX_SIZE = 100 * 1024 * 1024;

  private static final String TAG = "TransparentVideoCache";
  private static final String DIRECTORY = "react-native-transparent-video";
  private static final String PARTIAL_SUFFIX = ".part";
  private static final long PARTIAL_MAX_AGE_MS = TimeUnit.HOURS.toMillis(1);
  private static final int MAX_DOWNLOADS = 4;
  private static final int TIMEOUT_SECONDS = 30;

  private static VideoCache instance;

  private final File directory;
  private final Handler mainHandler = new Handler(Looper.getMainLooper());
  private final ThreadPoolExecutor executor;
  // By name of the file. Views that show the same video share its download.
  private final Map<String, Download> downloads = new HashMap<>();
  private OkHttpClient client;

  @MainThread
  static VideoCache getInstance(Context context) {
    if (instance == null) {
      instance = new VideoCache(new File(context.getApplicationContext().getCacheDir(), DIRECTORY));
    }
    return instance;
  }

  private VideoCache(File directory) {
    this.directory = directory;
    executor = new ThreadPoolExecutor(
      MAX_DOWNLOADS, MAX_DOWNLOADS, 10, TimeUnit.SECONDS, new LinkedBlockingQueue<>());
    executor.allowCoreThreadTimeOut(true);
    executor.execute(this::deleteAbandonedDownloads);
  }

  /**
   * Gives the file of a video to the listener, once it is downloaded. If it already is, the
   * listener is called right away and there is no request to cancel: null is returned.
   */
  @MainThread
  @Nullable
  Request load(String url, Map<String, String> headers, Listener listener) {
    String name = fileName(url, headers);
    File file = new File(directory, name);
    if (file.isFile()) {
      // Tells when it was last used
      file.setLastModified(System.currentTimeMillis());
      listener.onVideoReady(file);
      return null;
    }

    Download download = downloads.get(name);
    if (download == null) {
      download = new Download(file);
      downloads.put(name, download);
      startDownload(download, url, new HashMap<>(headers));
    }
    Request request = new Request(listener, download);
    download.requests.add(request);
    return request;
  }

  /** Deletes a video, for it to be downloaded again the next time. */
  @MainThread
  void remove(File file) {
    if (directory.equals(file.getParentFile()) && !file.delete()) {
      Log.w(TAG, "Could not delete " + file);
    }
  }

  @MainThread
  private void startDownload(Download download, String url, Map<String, String> headers) {
    if (client == null) {
      // The client of the app, with its certificates, cookies and proxy. It has no timeout.
      client = OkHttpClientProvider.getOkHttpClient().newBuilder()
        .connectTimeout(TIMEOUT_SECONDS, TimeUnit.SECONDS)
        .readTimeout(TIMEOUT_SECONDS, TimeUnit.SECONDS)
        .cache(null)
        .build();
    }
    download.task = () -> {
      String error = null;
      try {
        download(url, headers, download.file);
        trim(download.file);
      } catch (IOException | RuntimeException e) {
        // Urls and headers that are not valid throw runtime exceptions
        error = e.getMessage() != null ? e.getMessage() : e.toString();
      }
      String result = error;
      mainHandler.post(() -> finishDownload(download, result));
    };
    executor.execute(download.task);
  }

  @MainThread
  private void finishDownload(Download download, @Nullable String error) {
    downloads.remove(download.file.getName());
    for (Request request : new ArrayList<>(download.requests)) {
      if (!download.requests.contains(request)) {
        // It was cancelled by a listener that was called before
        continue;
      }
      if (error == null) {
        request.listener.onVideoReady(download.file);
      } else {
        request.listener.onVideoError("Could not download the video: " + error);
      }
    }
  }

  @WorkerThread
  private void download(String url, Map<String, String> headers, File file) throws IOException {
    okhttp3.Request.Builder request = new okhttp3.Request.Builder().url(url);
    for (Map.Entry<String, String> header : headers.entrySet()) {
      request.header(header.getKey(), header.getValue());
    }
    try (Response response = client.newCall(request.build()).execute()) {
      ResponseBody body = response.body();
      if (!response.isSuccessful() || body == null) {
        throw new IOException("the server answered with status " + response.code());
      }
      // The system can delete the directory at any time
      if (!directory.isDirectory() && !directory.mkdirs() && !directory.isDirectory()) {
        throw new IOException("could not create " + directory);
      }
      File partial = File.createTempFile("download", PARTIAL_SUFFIX, directory);
      try {
        try (InputStream input = body.byteStream();
             OutputStream output = new FileOutputStream(partial)) {
          byte[] buffer = new byte[16 * 1024];
          int count;
          while ((count = input.read(buffer)) != -1) {
            output.write(buffer, 0, count);
          }
        }
        if (!partial.renameTo(file)) {
          throw new IOException("could not write " + file);
        }
      } finally {
        partial.delete();
      }
    }
  }

  /**
   * Deletes the videos that were used the least recently until the others fit. One that is playing
   * can be deleted, as the player keeps it open.
   */
  @WorkerThread
  private synchronized void trim(File latest) {
    File[] files = directory.listFiles((dir, name) -> !name.endsWith(PARTIAL_SUFFIX));
    if (files == null) {
      return;
    }
    long size = 0;
    Map<File, Long> dates = new HashMap<>();
    for (File file : files) {
      size += file.length();
      // Read once, as it can change while sorting
      dates.put(file, file.lastModified());
    }
    Arrays.sort(files, (a, b) -> Long.compare(dates.get(a), dates.get(b)));
    for (File file : files) {
      if (size <= MAX_SIZE) {
        return;
      }
      long length = file.length();
      if (!file.equals(latest) && file.delete()) {
        size -= length;
      }
    }
  }

  @WorkerThread
  private void deleteAbandonedDownloads() {
    File[] files = directory.listFiles((dir, name) -> name.endsWith(PARTIAL_SUFFIX));
    if (files == null) {
      return;
    }
    for (File file : files) {
      if (System.currentTimeMillis() - file.lastModified() > PARTIAL_MAX_AGE_MS) {
        file.delete();
      }
    }
  }

  /** Headers count too, as what a server answers may depend on them: on who is logged in, say. */
  private static String fileName(String url, Map<String, String> headers) {
    StringBuilder key = new StringBuilder(url);
    for (Map.Entry<String, String> header : new TreeMap<>(headers).entrySet()) {
      key.append('\n').append(header.getKey()).append(": ").append(header.getValue());
    }
    try {
      byte[] digest = MessageDigest.getInstance("SHA-256").digest(key.toString().getBytes("UTF-8"));
      StringBuilder name = new StringBuilder();
      for (byte value : digest) {
        name.append(String.format("%02x", value));
      }
      return name.toString();
    } catch (NoSuchAlgorithmException | UnsupportedEncodingException e) {
      throw new IllegalStateException(e);
    }
  }
}
