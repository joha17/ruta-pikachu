package io.github.joha17.rutapikachu;

import android.net.Uri;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;

/** Archivos temporales para el menú «Compartir» (respaldos, Excel, imágenes). Android borra la caché solo. */
@CapacitorPlugin(name = "CacheFile")
public class CacheFilePlugin extends Plugin {

    /** Escribe un trozo en base64; `append` lo agrega al final. Devuelve la dirección del archivo. */
    @PluginMethod
    public void write(PluginCall call) {
        String name = call.getString("name", "");
        String data = call.getString("data");
        if (name.isEmpty() || data == null) {
            call.reject("name/data");
            return;
        }
        File dir = new File(getContext().getCacheDir(), "compartir");
        // Solo el nombre: nunca fuera de la carpeta.
        File file = new File(dir, new File(name).getName());
        if (!dir.isDirectory() && !dir.mkdirs()) {
            call.reject("mkdirs");
            return;
        }
        try (FileOutputStream out = new FileOutputStream(file, Boolean.TRUE.equals(call.getBoolean("append", false)))) {
            out.write(Base64.decode(data, Base64.DEFAULT));
        } catch (IOException | IllegalArgumentException e) {
            call.reject("write", e);
            return;
        }
        JSObject r = new JSObject();
        r.put("uri", Uri.fromFile(file).toString());
        call.resolve(r);
    }
}
