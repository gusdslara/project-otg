package otg;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;

final class Client {
    static final class Failure extends Exception {
        final int status;
        Failure(int status, String message) { super(message); this.status = status; }
    }

    interface Bridge { JSONObject call(JSONObject payload) throws Exception; }

    static boolean phoneSharing(Context context) {
        return context.getSharedPreferences("bridge", Context.MODE_PRIVATE).getBoolean("enabled", false);
    }

    static void phoneSharing(Context context, boolean enabled) {
        context.getSharedPreferences("bridge", Context.MODE_PRIVATE).edit().putBoolean("enabled", enabled).apply();
    }

    static final class Machine {
        final String id, name, remote, local, pin, token;
        volatile String discovered;
        final boolean viaPhone, account;
        Machine(String id, String name, String remote, String local, String pin, String token) {
            this(id, name, remote, local, pin, token, false);
        }

        Machine(String id, String name, String remote, String local, String pin, String token, boolean viaPhone) {
            this(id,name,remote,local,pin,token,viaPhone,false);
        }
        Machine(String id, String name, String remote, String local, String pin, String token, boolean viaPhone, boolean account) {
            this.account = account;
            this.viaPhone = viaPhone;
            this.id = id; this.name = name; this.remote = remote; this.local = local; this.pin = pin; this.token = token;
        }

        String route() { return remote.isEmpty() ? "" : remote + "/pc/" + id; }
    }

    private final SharedPreferences preferences;
    private final SharedPreferences accountPrefs;
    private final Bridge bridge;
    Client(Context context) {
        accountPrefs=context.getSharedPreferences("relayLogin",Context.MODE_PRIVATE);
        preferences = context.getSharedPreferences("machines", Context.MODE_PRIVATE);
        Bridge optional;
        try {
            optional = (Bridge) Class.forName("otg.GmsBridge").getConstructor(Context.class).newInstance(context);
        } catch (ReflectiveOperationException failure) { optional = null; }
        bridge = optional;
    }

    boolean bridgeAvailable() { return bridge != null; }

    List<Machine> companionMachines() throws Exception {
        if (bridge == null) throw new Failure(503, "Integração com o celular indisponível neste APK.");
        List<Machine> result = new ArrayList<>();
        for (JSONObject item : list(bridge.call(json("operation", "machines")).optJSONArray("machines"))) {
            String id = item.getString("id");
            if (!id.matches("[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}")) continue;
            result.add(new Machine(id, item.getString("name"), "", "", "", "", true));
        }
        return result;
    }

    static JSONObject json(Object... pairs) {
        try {
            JSONObject value = new JSONObject();
            for (int i = 0; i < pairs.length; i += 2) value.put((String) pairs[i], pairs[i + 1]);
            return value;
        } catch (Exception e) {
            throw new IllegalArgumentException(e);
        }
    }

    static List<JSONObject> list(JSONArray values) {
        List<JSONObject> result = new ArrayList<>();
        if (values != null) for (int i = 0; i < values.length(); i++) {
            JSONObject row = values.optJSONObject(i);
            if (row != null) result.add(row);
        }
        return result;
    }

    private static SecretKey key() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (!store.containsAlias("otg-device")) {
            KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
            generator.init(new KeyGenParameterSpec.Builder("otg-device",
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
            return generator.generateKey();
        }
        return (SecretKey) store.getKey("otg-device", null);
    }

    private static String encrypt(JSONObject details) throws Exception {
        Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE,key());
        String iv=Base64.encodeToString(cipher.getIV(),Base64.NO_WRAP);
        String data=Base64.encodeToString(cipher.doFinal(details.toString().getBytes(StandardCharsets.UTF_8)),Base64.NO_WRAP);
        return iv+"."+data;
    }

    private static JSONObject decrypt(String value) throws Exception {
        String[] parts=value.split("\\.",2);
        Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE,key(),new GCMParameterSpec(128,Base64.decode(parts[0],Base64.NO_WRAP)));
        return new JSONObject(new String(cipher.doFinal(Base64.decode(parts[1],Base64.NO_WRAP)),StandardCharsets.UTF_8));
    }

    synchronized void save(Machine machine) throws Exception {
        JSONObject details = json("id", machine.id, "name", machine.name, "remote", machine.remote,
            "local", machine.local, "pin", machine.pin, "token", machine.token, "viaPhone", machine.viaPhone);
        if (!preferences.edit().putString(machine.id, encrypt(details)).commit()) {
            throw new IOException("Não foi possível salvar o pareamento.");
        }
    }

    List<Machine> machines() {
        List<Machine> result = new ArrayList<>();
        for (Object value : preferences.getAll().values()) {
            try {
                JSONObject data=decrypt(value.toString());
                result.add(new Machine(data.getString("id"), data.getString("name"), data.getString("remote"),
                    data.getString("local"), data.getString("pin"), data.getString("token"), data.optBoolean("viaPhone")));
            } catch (Exception ignored) {
                // Invalidated credentials require pairing again.
            }
        }
        if(hasLogin()) {
            try {
                JSONObject session=decrypt(accountPrefs.getString("session",""));
                String remote=session.getString("remote");
                for(JSONObject pc:list(session.getJSONArray("machines"))){
                    String id=pc.getString("id");
                    if(result.stream().anyMatch(m->m.id.equals(id) && !m.viaPhone))continue;
                    result.removeIf(m->m.id.equals(id));
                    result.add(new Machine(id,id,remote,"","",session.getString("token"),false,true));
                }
            }catch(Exception invalid){ accountPrefs.edit().remove("session").apply(); }
        }
        return result;
    }

    boolean hasLogin() { return accountPrefs.contains("session"); }

    String loginServer() { return accountPrefs.getString("server","https://projetos.gustavolara.pro"); }

    List<Machine> login(String address,String password) throws Exception {
        String remote=endpoint(address);
        if(remote.isEmpty() || password.isEmpty())throw new Failure(400,"Informe o servidor e a senha.");
        JSONObject session=fetch(remote+"/v1/login","","",json("password",password),null,5000);
        session.getString("token");
        session.getJSONArray("machines");
        session.put("remote",remote);
        if(!accountPrefs.edit().putString("session",encrypt(session)).putString("server",remote).commit())
            throw new IOException("Não foi possível salvar a sessão.");
        return machines();
    }

    void logout() throws Exception {
        JSONObject session=decrypt(accountPrefs.getString("session",""));
        try {
            fetch(session.getString("remote")+"/v1/logout","",session.getString("token"),json(),null,5000);
        }finally{accountPrefs.edit().remove("session").commit();}
    }

    void forget(Machine machine) { preferences.edit().remove(machine.id).apply(); }

    private static String endpoint(String value) throws Exception {
        if (value == null || value.trim().isEmpty()) return "";
        URL url = new URL(value.trim());
        if (!url.getProtocol().equals("https") || url.getHost().trim().isEmpty() || url.getUserInfo() != null
            || url.getQuery() != null || url.getRef() != null) {
            throw new Failure(400, "Use um endereço HTTPS válido.");
        }
        return url.toString().replaceFirst("/+$", "");
    }

    static Uri link(String remote, String id, String code) {
        return new Uri.Builder().scheme("otg").authority("pair").appendQueryParameter("remote", remote)
            .appendQueryParameter("id", id).appendQueryParameter("code", code).build();
    }

    Machine pair(Uri link, String deviceName) throws Exception {
        if (!"otg".equals(link.getScheme()) || !"pair".equals(link.getHost())) throw new Failure(400, "Link de pareamento inválido.");
        String id = link.getQueryParameter("id");
        String code = link.getQueryParameter("code");
        String remote = endpoint(link.getQueryParameter("remote"));
        String local = endpoint(link.getQueryParameter("local"));
        String pin = link.getQueryParameter("pin");
        if (id == null || !id.matches("[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}") || code == null || !code.matches("[a-fA-F0-9]{12}")
            || (remote.isEmpty() && local.isEmpty()) || (!local.isEmpty() && (pin == null || !pin.matches("[a-fA-F0-9]{64}")))) {
            throw new Failure(400, "Confira a máquina, o endereço e o código de pareamento.");
        }
        Machine unpaired = new Machine(id, id, remote, local, pin == null ? "" : pin, "");
        JSONObject result = request(unpaired, "/v1/pair", json("code", code, "name", deviceName), null);
        JSONObject identity = result.getJSONObject("machine");
        if (!id.equals(identity.getString("id"))) throw new Failure(401, "A identidade do PC não corresponde ao pareamento.");
        Machine machine = new Machine(id, identity.getString("name"), remote, local, unpaired.pin, result.getString("token"));
        save(machine);
        return machine;
    }

    JSONObject get(Machine machine, String path) throws Exception {
        return request(machine, path, null, null);
    }

    JSONObject post(Machine machine, String path, JSONObject body) throws Exception {
        return request(machine, path, body, UUID.randomUUID().toString());
    }

    JSONObject request(Machine machine, String path, JSONObject body, String requestId) throws Exception {
        if (machine.viaPhone) {
            if (bridge == null) throw new Failure(503, "Integração com o celular indisponível neste APK.");
            return bridge.call(json("machine", machine.id, "path", path, "body", body, "requestId", requestId));
        }
        if(machine.account){
            try { return fetch(machine.route()+path,"",machine.token,body,requestId,5000); }
            catch(Failure error){
                if(error.status==401)throw new Failure(401,"Sessão expirada. Entre novamente com a senha do site.");
                throw error;
            }
        }
        IOException problem = null;
        String local = machine.discovered == null ? machine.local : machine.discovered;
        if (!local.isEmpty()) {
            try {
                return fetch(local + path, machine.pin, machine.token, body, requestId, 2300);
            } catch (IOException error) {
                problem = error;
            }
        }
        if (!machine.route().isEmpty()) return fetch(machine.route() + path, "", machine.token, body, requestId, 5000);
        if (problem != null) throw problem;
        throw new Failure(503, "Nenhum caminho disponível para este PC.");
    }

    private static void verify(X509Certificate certificate, String expected) throws CertificateException {
        try {
            certificate.checkValidity();
            byte[] bytes = MessageDigest.getInstance("SHA-256").digest(certificate.getEncoded());
            StringBuilder actual = new StringBuilder();
            for (byte b : bytes) actual.append(String.format(java.util.Locale.ROOT, "%02x", b & 255));
            if (!actual.toString().equalsIgnoreCase(expected)) throw new CertificateException("Certificado LAN diferente.");
        } catch (CertificateException e) {
            throw e;
        } catch (Exception e) {
            throw new CertificateException(e);
        }
    }

    private static JSONObject fetch(String address, String pin, String token, JSONObject body, String requestId, int timeout) throws Exception {
        HttpsURLConnection connection = (HttpsURLConnection) new URL(address).openConnection();
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(timeout);
            connection.setReadTimeout(26_000);
            connection.setRequestProperty("Accept", "application/json");
            if (!token.isEmpty()) connection.setRequestProperty("Authorization", "Bearer " + token);
            if (requestId != null) connection.setRequestProperty("Idempotency-Key", requestId);
            if (!pin.isEmpty()) {
                SSLContext ssl = SSLContext.getInstance("TLS");
                X509TrustManager trust = new X509TrustManager() {
                    public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
                    public void checkClientTrusted(X509Certificate[] chain, String auth) throws CertificateException { throw new CertificateException(); }
                    public void checkServerTrusted(X509Certificate[] chain, String auth) throws CertificateException {
                        if (chain == null || chain.length == 0) throw new CertificateException();
                        verify(chain[0], pin);
                    }
                };
                ssl.init(null, new TrustManager[] { trust }, new SecureRandom());
                connection.setSSLSocketFactory(ssl.getSocketFactory());
                connection.setHostnameVerifier((host, session) -> {
                    try {
                        verify((X509Certificate) session.getPeerCertificates()[0], pin);
                        return true;
                    } catch (Exception e) { return false; }
                });
            }
            if (body != null) {
                byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
                connection.setRequestMethod("POST");
                connection.setRequestProperty("Content-Type", "application/json");
                connection.setFixedLengthStreamingMode(bytes.length);
                connection.setDoOutput(true);
                try (java.io.OutputStream output = connection.getOutputStream()) { output.write(bytes); }
            }
            int status = connection.getResponseCode();
            try (InputStream input = status >= 400 ? connection.getErrorStream() : connection.getInputStream()) {
                JSONObject result;
                try {
                    result = input == null ? new JSONObject() : new JSONObject(read(input));
                } catch (org.json.JSONException error) {
                    throw new Failure(status, "Resposta inválida do servidor OTG.");
                }
                if (status < 200 || status >= 300) throw new Failure(status, result.optString("error", "PC indisponível."));
                return result;
            }
        } finally { connection.disconnect(); }
    }

    private static String read(InputStream input) throws IOException {
        byte[] bytes = new byte[8192];
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        for (int count; (count = input.read(bytes)) >= 0;) {
            if (output.size() + count > 2 * 1024 * 1024) throw new IOException("Resposta do PC muito grande.");
            output.write(bytes, 0, count);
        }
        return new String(output.toByteArray(), StandardCharsets.UTF_8);
    }
}
