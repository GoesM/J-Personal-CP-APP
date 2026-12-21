package cn.goesm.jcp;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.os.Build;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;

import static android.content.pm.PackageManager.COMPONENT_ENABLED_STATE_DISABLED;
import static android.content.pm.PackageManager.COMPONENT_ENABLED_STATE_ENABLED;
import static android.content.pm.PackageManager.DONT_KILL_APP;

// The package manager persists enabled aliases across process restarts and upgrades.
// CoupleActivity itself stays enabled for notifications and the current WebView.
final class CoupleIcons {
    // This runs on the local worker. Persist before returning so an immediate
    // reboot cannot undo the new selection while PackageManager queues a write.
    private static final int FLAGS = DONT_KILL_APP | (Build.VERSION.SDK_INT >= 30 ? PackageManager.SYNCHRONOUS : 0);

    private static List<ComponentName> launchers(PackageManager manager, String pkg) {
        Intent intent = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setPackage(pkg);
        List<ComponentName> current = new ArrayList<>();
        for (ResolveInfo result : manager.queryIntentActivities(intent, 0)) {
            ActivityInfo info = result.activityInfo;
            if (pkg.equals(info.packageName) && LauncherActivity.class.getName().equals(info.targetActivity)) {
                current.add(new ComponentName(pkg, info.name));
            }
        }
        return current;
    }

    static synchronized boolean set(Context context, Object key) throws IOException {
        if (!(key instanceof String) || (!key.equals("") && !((String) key).matches("[ei][ns][tf][jp]_[ei][ns][tf][jp]"))) {
            throw new IOException("请选择有效的情侣图标");
        }
        String pkg = context.getPackageName();
        ComponentName next = new ComponentName(pkg, pkg + (key.equals("") ? ".MainActivity" : ".CoupleIcon_" + key));
        PackageManager manager = context.getPackageManager();
        try {
            ActivityInfo info = manager.getActivityInfo(next, PackageManager.MATCH_DISABLED_COMPONENTS);
            if (!LauncherActivity.class.getName().equals(info.targetActivity)) throw new IOException("找不到此情侣图标");

            List<ComponentName> previous = launchers(manager, pkg);
            if (previous.remove(next) && previous.isEmpty()) return true;
            if (Build.VERSION.SDK_INT >= 33) {
                Api33.switchTogether(manager, next, previous);
            } else {
                // Older systems cannot batch changes. Verify the new entry before
                // removing any old one, even if a previous switch was interrupted.
                manager.setComponentEnabledSetting(next, COMPONENT_ENABLED_STATE_ENABLED, FLAGS);
                if (!launchers(manager, pkg).contains(next)) throw new IOException("新图标无法启用，已保留原图标");
                for (ComponentName old : previous) {
                    manager.setComponentEnabledSetting(old, COMPONENT_ENABLED_STATE_DISABLED, FLAGS);
                }
            }
            List<ComponentName> active = launchers(manager, pkg);
            if (active.size() != 1 || !active.contains(next)) throw new IOException("桌面图标切换未完成，请重试");
            return true;
        } catch (PackageManager.NameNotFoundException | RuntimeException e) {
            throw new IOException("此设备暂时无法切换桌面图标，请重试");
        }
    }

    private static final class Api33 {
        static void switchTogether(PackageManager manager, ComponentName next, List<ComponentName> previous) {
            List<PackageManager.ComponentEnabledSetting> changes = new ArrayList<>();
            changes.add(new PackageManager.ComponentEnabledSetting(next, COMPONENT_ENABLED_STATE_ENABLED, FLAGS));
            for (ComponentName old : previous) {
                changes.add(new PackageManager.ComponentEnabledSetting(old, COMPONENT_ENABLED_STATE_DISABLED, FLAGS));
            }
            manager.setComponentEnabledSettings(changes);
        }
    }
}
