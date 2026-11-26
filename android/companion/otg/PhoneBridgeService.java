package otg;

import android.content.pm.PackageManager;

import com.google.android.gms.tasks.Task;
import com.google.android.gms.tasks.Tasks;
import com.google.android.gms.wearable.WearableListenerService;

import org.json.JSONArray;
import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class PhoneBridgeService extends WearableListenerService {
    private final ExecutorService workers = Executors.newFixedThreadPool(2);

    @Override public Task<byte[]> onRequest(String nodeId, String path, byte[] bytes) {
        if (!GmsBridge.PATH.equals(path) || getPackageManager().hasSystemFeature(PackageManager.FEATURE_WATCH)) return null;
        return Tasks.call(workers, () -> {
            if (!Client.phoneSharing(this) || GmsBridge.nodes(this).stream().noneMatch(node -> node.getId().equals(nodeId))) {
                return response(403, Client.json("error", "Habilite o acesso do relógio no celular."));
            }
            if (bytes.length > 54_000) return response(413, Client.json("error", "Mensagem grande demais para o relógio."));
            try {
                JSONObject payload = new JSONObject(new String(bytes, StandardCharsets.UTF_8));
                Client phone = new Client(this);
                if ("machines".equals(payload.optString("operation"))) {
                    JSONArray machines = new JSONArray();
                    for (Client.Machine machine : phone.machines()) if (!machine.viaPhone) {
                        machines.put(Client.json("id", machine.id, "name", machine.name));
                    }
                    return response(200, Client.json("machines", machines));
                }
                String target = payload.getString("machine");
                Client.Machine machine = phone.machines().stream().filter(pc -> pc.id.equals(target) && !pc.viaPhone)
                    .findFirst().orElseThrow(() -> new Client.Failure(404, "PC indisponível no celular."));
                String endpoint = payload.getString("path");
                JSONObject body = payload.optJSONObject("body");
                if (body == null && !endpoint.matches("/v1/(inventory|sessions/[a-zA-Z0-9._-]+(?:/before/[0-9]{1,10})?)") ||
                    body != null && !endpoint.matches("/v1/(start|resume|message|decision|interrupt|settings|github|command)")) {
                    throw new Client.Failure(404, "Operação indisponível via relógio.");
                }
                JSONObject result = phone.request(machine, endpoint, body, payload.optString("requestId"));
                if (result.has("messages")) {
                    JSONArray recent = new JSONArray();
                    JSONArray messages = result.getJSONArray("messages");
                    for (int i = Math.max(0, messages.length() - 5); i < messages.length(); i++) {
                        JSONObject message = messages.getJSONObject(i);
                        String text = message.optString("text");
                        recent.put(Client.json("role", message.optString("role"),
                            text.length() > 3500 ? text.substring(0, 3500) + "…" : text));
                    }
                    result.put("messages", recent);
                }
                return response(200, result);
            } catch (Client.Failure error) {
                return response(error.status, Client.json("error", error.getMessage()));
            } catch (Exception error) {
                return response(503, Client.json("error", "O celular não conseguiu alcançar o PC."));
            }
        });
    }

    private static byte[] response(int status, JSONObject data) {
        byte[] bytes = Client.json("status", status, "body", data).toString().getBytes(StandardCharsets.UTF_8);
        return bytes.length <= 85_000 ? bytes : Client.json("status", 413,
            "body", Client.json("error", "Conteúdo grande demais. Abra esta sessão no celular.")).toString().getBytes(StandardCharsets.UTF_8);
    }

    @Override public void onDestroy() {
        workers.shutdownNow();
        super.onDestroy();
    }
}
