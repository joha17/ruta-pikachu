package io.github.joha17.rutapikachu;

import android.app.Activity;
import android.content.Intent;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.IntentSenderRequest;
import androidx.activity.result.contract.ActivityResultContracts;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.auth.api.identity.AuthorizationClient;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.ClearTokenRequest;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.common.api.CommonStatusCodes;
import com.google.android.gms.common.api.Scope;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Scanner;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONException;
import org.json.JSONObject;

/** Permiso de Google Drive con Google Play Services (el inicio de sesión web no funciona en un WebView). */
@CapacitorPlugin(name = "GoogleAuth")
public class GoogleAuthPlugin extends Plugin {

    /** Play Services puede devolver un token guardado que está por vencer: con menos de esto se pide otro. */
    private static final int MIN_SECONDS = 10 * 60;

    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private AuthorizationClient client;
    private ActivityResultLauncher<IntentSenderRequest> consent;
    private PluginCall waiting;

    @Override
    public void load() {
        client = Identity.getAuthorizationClient(getActivity());
        consent = getActivity().registerForActivityResult(
            new ActivityResultContracts.StartIntentSenderForResult(),
            (result) -> onConsent(result.getResultCode(), result.getData())
        );
    }

    @Override
    protected void handleOnDestroy() {
        io.shutdown();
    }

    @PluginMethod
    public void authorize(PluginCall call) {
        List<Scope> scopes = new ArrayList<>();
        try {
            for (Object s : call.getArray("scopes", new JSArray()).toList()) scopes.add(new Scope(s.toString()));
        } catch (JSONException e) {
            call.reject("scopes", e);
            return;
        }
        if (scopes.isEmpty()) {
            call.reject("scopes");
            return;
        }
        request(call, AuthorizationRequest.builder().setRequestedScopes(scopes).build(), true);
    }

    private void request(PluginCall call, AuthorizationRequest req, boolean mayRefresh) {
        client
            .authorize(req)
            .addOnSuccessListener((r) -> {
                if (!r.hasResolution()) {
                    finish(call, req, r, mayRefresh);
                } else if (Boolean.TRUE.equals(call.getBoolean("silent", false))) {
                    call.reject("consent", "CONSENT");
                } else if (waiting != null) {
                    call.reject("busy", "BUSY");
                } else {
                    waiting = call;
                    consent.launch(new IntentSenderRequest.Builder(r.getPendingIntent().getIntentSender()).build());
                }
            })
            .addOnFailureListener((e) -> fail(call, e));
    }

    private void onConsent(int code, Intent data) {
        PluginCall call = waiting;
        waiting = null;
        if (call == null) return;
        if (code != Activity.RESULT_OK && data == null) {
            call.reject("canceled", "CANCELED");
            return;
        }
        try {
            finish(call, null, client.getAuthorizationResultFromIntent(data), false);
        } catch (ApiException e) {
            fail(call, e);
        }
    }

    /** Entrega el token con el tiempo que le queda. `req` solo hace falta para poder pedir otro. */
    private void finish(PluginCall call, AuthorizationRequest req, AuthorizationResult r, boolean mayRefresh) {
        String token = r.getAccessToken();
        if (token == null) {
            call.reject("token", "NO_TOKEN");
            return;
        }
        List<String> scopes = r.getGrantedScopes();
        io.execute(() -> {
            int left;
            try {
                left = secondsLeft(token);
            } catch (IOException | JSONException e) {
                call.reject("offline", "OFFLINE", e);
                return;
            }
            if (left < MIN_SECONDS && mayRefresh) {
                client
                    .clearToken(ClearTokenRequest.builder().setToken(token).build())
                    .addOnSuccessListener((v) -> request(call, req, false))
                    .addOnFailureListener((e) -> fail(call, e));
                return;
            }
            if (left <= 0) {
                call.reject("expired", "NO_TOKEN");
                return;
            }
            JSObject out = new JSObject();
            out.put("access", token);
            out.put("expiresIn", left);
            out.put("scopes", new JSArray(scopes));
            call.resolve(out);
        });
    }

    /** Le pregunta a Google cuánto le queda al token; 0 si ya no sirve. */
    private static int secondsLeft(String token) throws IOException, JSONException {
        HttpURLConnection c = (HttpURLConnection) new URL("https://oauth2.googleapis.com/tokeninfo").openConnection();
        try {
            c.setConnectTimeout(15000);
            c.setReadTimeout(15000);
            c.setRequestMethod("POST");
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
            c.getOutputStream().write(("access_token=" + token).getBytes(StandardCharsets.UTF_8));
            int status = c.getResponseCode();
            if (status == 400 || status == 401) return 0;
            if (status != 200) throw new IOException("tokeninfo " + status);
            try (InputStream in = c.getInputStream(); Scanner s = new Scanner(in, "UTF-8").useDelimiter("\\A")) {
                return new JSONObject(s.hasNext() ? s.next() : "{}").optInt("expires_in", 0);
            }
        } finally {
            c.disconnect();
        }
    }

    private static void fail(PluginCall call, Exception e) {
        int code = e instanceof ApiException ? ((ApiException) e).getStatusCode() : CommonStatusCodes.ERROR;
        if (code == CommonStatusCodes.CANCELED) call.reject("canceled", "CANCELED", e);
        else if (code == CommonStatusCodes.NETWORK_ERROR) call.reject("offline", "OFFLINE", e);
        // Play Services da un «8 INTERNAL_ERROR» genérico; la causa real viene solo en el texto.
        else if (String.valueOf(e.getMessage()).contains("UNREGISTERED_ON_API_CONSOLE")) call.reject("unregistered", "UNREGISTERED", e);
        else call.reject(CommonStatusCodes.getStatusCodeString(code) + " · " + e.getMessage(), "GOOGLE", e);
    }
}
