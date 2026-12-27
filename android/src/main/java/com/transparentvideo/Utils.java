package com.transparentvideo;

import android.content.Context;

public class Utils {
  /**
   * Returns the id of the raw resource with the given name, or 0 if there is none.
   */
  public static int getRawResourceId(Context context, String resourceName) {
    return context.getResources().getIdentifier(resourceName, "raw", context.getPackageName());
  }
}
