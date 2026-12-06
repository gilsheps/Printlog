package com.threedsheps.printlog;

import android.os.Bundle;
import android.webkit.WebView;

import androidx.activity.OnBackPressedCallback;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SecureStorePlugin.class); // the Bambu token, encrypted with the Android Keystore
        registerPlugin(BambuWebPlugin.class); // "sign in through the Bambu website" (Apple / Facebook / Google accounts)
        registerPlugin(DeviceFilesPlugin.class); // STL / 3MF from the device picker and from "Open with" / Share
        registerPlugin(VideoSharePlugin.class); // the assembly animation: saved to Movies/PrintLog and shared
        super.onCreate(savedInstanceState);

        // Back: the app closes what is open first (a dialog, the 3D view, the menu, the search, a filter),
        // like its close button. Only when nothing is open does Back leave the app.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView wv = getBridge() != null ? getBridge().getWebView() : null;
                if (wv == null) { leave(); return; }
                wv.evaluateJavascript(
                    "(function(){try{return !!(window.printlogBack&&window.printlogBack())}catch(e){return false}})()",
                    (handled) -> { if (!"true".equals(handled)) leave(); });
            }

            private void leave() {
                setEnabled(false);
                getOnBackPressedDispatcher().onBackPressed();
                setEnabled(true);
            }
        });
    }
}
