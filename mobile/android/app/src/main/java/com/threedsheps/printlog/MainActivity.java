package com.threedsheps.printlog;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SecureStorePlugin.class); // the Bambu token, encrypted with the Android Keystore
        super.onCreate(savedInstanceState);
    }
}
