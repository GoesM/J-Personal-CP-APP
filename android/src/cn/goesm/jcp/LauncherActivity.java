package cn.goesm.jcp;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;

// Disabling an alias can finish its task even with DONT_KILL_APP. Start the
// WebView in its own stable task so changing the icon keeps open forms intact.
public final class LauncherActivity extends Activity {
    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        startActivity(new Intent(this, CoupleActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        finish();
    }
}
