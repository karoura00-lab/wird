package com.wirdapp;

import android.app.Application;
import com.facebook.react.ReactApplication;
import com.facebook.react.ReactNativeHost;
import com.facebook.react.ReactPackage;
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint;
import com.facebook.react.defaults.DefaultReactNativeHost;
import com.facebook.react.shell.MainReactPackage;
import com.zmxv.RNSound.RNSoundPackage;
import com.wirdapp.speech.SpeechPackage;
import com.wirdapp.store.StorePackage;
import com.wirdapp.reminder.ReminderPackage;
import com.facebook.soloader.SoLoader;
import java.util.Arrays;
import java.util.List;

public class MainApplication extends Application implements ReactApplication {
  private final ReactNativeHost mReactNativeHost = new DefaultReactNativeHost(this) {
    @Override public boolean getUseDeveloperSupport() { return false; }
    @Override protected List<ReactPackage> getPackages() { return Arrays.asList(new MainReactPackage(), new RNSoundPackage(), new SpeechPackage(), new StorePackage(), new ReminderPackage()); }
    @Override protected String getJSMainModuleName() { return "index"; }
    @Override protected boolean isNewArchEnabled() { return false; }
    @Override protected Boolean isHermesEnabled() { return Boolean.TRUE; }
  };

  @Override public ReactNativeHost getReactNativeHost() { return mReactNativeHost; }

  @Override
  public void onCreate() {
    super.onCreate();
    SoLoader.init(this, false);
    if (DefaultNewArchitectureEntryPoint.getFabricEnabled()) {
      DefaultNewArchitectureEntryPoint.load();
    }
  }
}
