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

// The endpoint and credential share one encrypted, atomic file, independent
// of the old application state and unused GitHub credential.
final class Vault {
    private static final String KEY = "jcp-cloud-v1";
    private final AtomicFile state, cloud;
    final Identity identity = new Identity(); // Memory only. Never serialized.

    Vault(Context context) {
        state = new AtomicFile(new File(context.getNoBackupFilesDir(), "state.json"));
        cloud = new AtomicFile(new File(context.getNoBackupFilesDir(), "cloud.enc"));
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

    synchronized void setCloud(JSONObject value) throws Exception {
        if (value == null) {
            identity.clear();
            cloud.delete();
            return;
        }
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key());
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        out.write(cipher.getIV());
        out.write(cipher.doFinal(value.toString().getBytes(UTF_8)));
        write(cloud, out.toByteArray());
        identity.clear();
    }

    synchronized JSONObject cloud() throws Exception {
        try {
            byte[] data = cloud.readFully();
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, data, 0, 12));
            return new JSONObject(new String(cipher.doFinal(data, 12, data.length - 12), UTF_8));
        } catch (FileNotFoundException missing) {
            return null;
        } catch (Exception damaged) {
            throw new IOException("无法读取本机云配置，请重新填写设备授权码");
        }
    }
}
