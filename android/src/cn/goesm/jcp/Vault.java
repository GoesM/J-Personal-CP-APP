package cn.goesm.jcp;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import java.io.*;
import java.security.KeyStore;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONObject;
import static java.nio.charset.StandardCharsets.UTF_8;

// Keep the sync token out of the WebView's state, backups and notification queue.
final class Vault {
    private static final String KEY = "jcp-token";
    private final AtomicFile state, token;

    Vault(Context context) {
        state = new AtomicFile(new File(context.getNoBackupFilesDir(), "state.json"));
        token = new AtomicFile(new File(context.getNoBackupFilesDir(), "token.enc"));
    }

    private static void write(AtomicFile file, byte[] data) throws IOException {
        FileOutputStream out = file.startWrite();
        try {
            out.write(data);
            file.finishWrite(out);
        } catch (IOException e) {
            file.failWrite(out);
            throw e;
        }
    }

    synchronized JSONObject load() throws Exception {
        try {
            return new JSONObject(new String(state.readFully(), UTF_8));
        } catch (FileNotFoundException missing) {
            return null;
        }
    }

    synchronized void save(JSONObject data) throws IOException {
        write(state, data.toString().getBytes(UTF_8));
    }

    private static SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(KEY)) return (SecretKey) ks.getKey(KEY, null);
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(KEY,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .build());
        return generator.generateKey();
    }

    synchronized void setToken(String value) throws Exception {
        value = value.trim();
        if (value.isEmpty()) {
            token.delete();
            return;
        }
        if (!value.matches("[!-~]{1,1024}")) throw new IOException("令牌格式有误");
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key());
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        out.write(cipher.getIV());
        out.write(cipher.doFinal(value.getBytes(UTF_8)));
        write(token, out.toByteArray());
    }

    synchronized String token() throws Exception {
        try {
            byte[] data = token.readFully();
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, data, 0, 12));
            return new String(cipher.doFinal(data, 12, data.length - 12), UTF_8);
        } catch (FileNotFoundException missing) {
            return "";
        } catch (Exception damaged) {
            throw new IOException("无法读取本机令牌，请清除并重新填写");
        }
    }
}
