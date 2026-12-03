package com.mediagod.signingcheck;

import android.app.Activity;
import android.os.Bundle;
import android.os.Build;
import android.content.pm.PackageManager;
import android.content.pm.PackageInfo;
import android.content.pm.Signature;
import android.graphics.Color;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.ScrollView;
import android.widget.Button;
import java.security.MessageDigest;
import java.util.Locale;

public final class MainActivity extends Activity {
    private static final String EXPECTED = "f0402010b19a69e8f46494788d506b669ab7d48bcbb43702ec5aa9a9399ab255";
    private TextView report;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setPadding(36, 24, 36, 24);
        layout.setBackgroundColor(Color.rgb(12, 20, 32));
        TextView title = new TextView(this);
        title.setText("Media God — signing check");
        title.setTextSize(28);
        title.setTextColor(Color.WHITE);
        layout.addView(title);
        TextView instructions = new TextView(this);
        instructions.setText("Read-only check. Take a photo of the result. This app cannot update, delete or clear Media God.");
        instructions.setTextSize(18);
        instructions.setTextColor(Color.LTGRAY);
        layout.addView(instructions);
        report = new TextView(this);
        report.setTextSize(18);
        report.setTextColor(Color.WHITE);
        report.setPadding(0, 14, 0, 14);
        layout.addView(report);
        Button refresh = new Button(this);
        refresh.setText("Check again");
        refresh.setOnClickListener(v -> inspect());
        layout.addView(refresh);
        Button close = new Button(this);
        close.setText("Close");
        close.setOnClickListener(v -> finish());
        layout.addView(close);
        scroll.addView(layout);
        setContentView(scroll);
        inspect();
        refresh.requestFocus();
    }

    private static String digest(Signature signer) throws Exception {
        byte[] bytes = MessageDigest.getInstance("SHA-256").digest(signer.toByteArray());
        StringBuilder hex = new StringBuilder(64);
        for (byte b : bytes) hex.append(String.format(Locale.ROOT, "%02x", b & 0xff));
        return hex.toString();
    }

    @SuppressWarnings("deprecation")
    private void inspectPackage(String pkg, StringBuilder out) {
        out.append("\n").append(pkg).append("\n");
        try {
            PackageManager pm = getPackageManager();
            int flags = Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
            PackageInfo info = pm.getPackageInfo(pkg, flags);
            long version = Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
            out.append("Version: ").append(info.versionName).append(" (").append(version).append(")\n");
            Signature[] signers = Build.VERSION.SDK_INT >= 28 && info.signingInfo != null
                    ? info.signingInfo.getApkContentsSigners() : info.signatures;
            if (signers == null || signers.length == 0) {
                out.append("Certificate unavailable. No compatibility conclusion.\n");
                return;
            }
            boolean singleMatch = signers.length == 1 && EXPECTED.equals(digest(signers[0]));
            for (Signature signer : signers) {
                String fp = digest(signer);
                out.append("SHA-256:\n").append(fp.substring(0,32)).append("\n").append(fp.substring(32)).append("\n");
            }
            out.append("Recovered release certificate: ").append(singleMatch ? "MATCH" : "MISMATCH").append("\n");
            if (Build.VERSION.SDK_INT >= 28 && info.signingInfo != null && !info.signingInfo.hasMultipleSigners()) {
                Signature[] history = info.signingInfo.getSigningCertificateHistory();
                if (history != null && history.length > 1) {
                    out.append("Signing history exists; release team must check lineage.\n");
                }
            }
        } catch (PackageManager.NameNotFoundException e) {
            out.append("Not installed or not visible.\n");
        } catch (Exception e) {
            out.append("Unable to verify certificate. No compatibility conclusion.\n");
        }
    }

    private void inspect() {
        StringBuilder out = new StringBuilder("Fire OS Android API: ").append(Build.VERSION.SDK_INT).append("\n");
        inspectPackage("com.mediagod.firetv", out);
        inspectPackage("com.mediagod.mobile", out);
        out.append("\nKeep the existing Media God app installed.");
        report.setText(out.toString());
    }
}
