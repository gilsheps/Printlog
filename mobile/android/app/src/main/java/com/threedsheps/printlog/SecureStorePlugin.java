package com.threedsheps.printlog;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Small secrets (the Bambu sign-in token) encrypted with an AES key that never leaves the
 * Android Keystore. Only the ciphertext is kept, in the app's private SharedPreferences.
 */
@CapacitorPlugin(name = "SecureStore")
public class SecureStorePlugin extends Plugin {
    private static final String KEY_ALIAS = "printlog-secure-store";
    private static final String PREFS = "printlog-secure";

    private SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(KEY_ALIAS)) return ((KeyStore.SecretKeyEntry) ks.getEntry(KEY_ALIAS, null)).getSecretKey();
        KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        kg.init(new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
        return kg.generateKey();
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static String name(PluginCall call) {
        String k = call.getString("key", "");
        return k == null || k.isEmpty() ? null : "v_" + k;
    }

    @PluginMethod
    public void set(PluginCall call) {
        String k = name(call);
        String value = call.getString("value", "");
        if (k == null) { call.reject("key is required"); return; }
        try {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, key());
            byte[] enc = c.doFinal(value.getBytes(StandardCharsets.UTF_8));
            String packed = Base64.encodeToString(c.getIV(), Base64.NO_WRAP) + ":" + Base64.encodeToString(enc, Base64.NO_WRAP);
            prefs().edit().putString(k, packed).apply();
            call.resolve();
        } catch (Exception e) {
            call.reject("could not store the value", e);
        }
    }

    @PluginMethod
    public void get(PluginCall call) {
        String k = name(call);
        if (k == null) { call.reject("key is required"); return; }
        JSObject ret = new JSObject();
        String packed = prefs().getString(k, null);
        if (packed == null) { ret.put("value", ""); call.resolve(ret); return; }
        try {
            String[] parts = packed.split(":", 2);
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)));
            ret.put("value", new String(c.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), StandardCharsets.UTF_8));
        } catch (Exception e) {
            // a key that was lost (app data restored on another phone): the value can't be read, sign in again
            prefs().edit().remove(k).apply();
            ret.put("value", "");
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String k = name(call);
        if (k != null) prefs().edit().remove(k).apply();
        call.resolve();
    }
}
