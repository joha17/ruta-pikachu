package io.github.joha17.rutapikachu;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(GoogleAuthPlugin.class);
        registerPlugin(CacheFilePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
