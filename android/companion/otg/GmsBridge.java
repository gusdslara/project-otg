package otg;

import android.content.Context;

import com.google.android.gms.tasks.Tasks;
import com.google.android.gms.wearable.Node;
import com.google.android.gms.wearable.Wearable;

import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.TimeUnit;

public final class GmsBridge implements Client.Bridge {
    static final String PATH = "/project-otg/v1";
    private final Context context;
    public GmsBridge(Context context) { this.context = context.getApplicationContext(); }

    static List<Node> nodes(Context context) throws Exception {
        return Tasks.await(Wearable.getNodeClient(context).getConnectedNodes(), 5, TimeUnit.SECONDS);
    }

    @Override public JSONObject call(JSONObject payload) throws Exception {
        List<Node> nodes = nodes(context);
        Collections.sort(nodes = new java.util.ArrayList<>(nodes), java.util.Comparator.comparing(Node::isNearby).reversed());
        for (Node node : nodes) {
            try {
                byte[] result = Tasks.await(Wearable.getMessageClient(context).sendRequest(node.getId(), PATH,
                    payload.toString().getBytes(StandardCharsets.UTF_8)), 30, TimeUnit.SECONDS);
                JSONObject response = new JSONObject(new String(result, StandardCharsets.UTF_8));
                int status = response.getInt("status");
                JSONObject body = response.getJSONObject("body");
                if (status != 200) throw new Client.Failure(status, body.optString("error", "Celular indisponível."));
                return body;
            } catch (java.util.concurrent.ExecutionException error) {
                // A node without the matching phone app can also appear here.
            }
            if (payload.optJSONObject("body") != null) break;
        }
        throw new Client.Failure(503, "Abra o Project OTG no celular pareado e permita o acesso do relógio.");
    }
}
