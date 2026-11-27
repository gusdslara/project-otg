package otg;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.RecognizerIntent;
import android.text.InputType;
import android.graphics.drawable.RippleDrawable;
import android.text.Editable;
import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.TextUtils;
import android.text.TextWatcher;
import android.text.style.BackgroundColorSpan;
import android.text.style.StyleSpan;
import android.text.style.TypefaceSpan;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;

public final class OtgActivity extends Activity {
    private static final int BACKGROUND = Color.rgb(14, 19, 21);
    private static final int SURFACE = Color.rgb(26, 33, 36);
    private static final int SURFACE_2 = Color.rgb(36, 45, 49);
    private static final int BORDER = Color.rgb(48, 61, 64);
    private static final int TEXT = Color.rgb(235, 242, 240);
    private static final int MUTED = Color.rgb(160, 180, 176);
    private static final int ACCENT = Color.rgb(135, 227, 193);
    private static final int ACCENT_INK = Color.rgb(12, 34, 27);
    private static final int USER_BUBBLE = Color.rgb(25, 79, 63);
    private static final int WARN = Color.rgb(240, 196, 92);
    private static final int BUSY = Color.rgb(110, 181, 245);
    private static final int DANGER = Color.rgb(240, 120, 110);
    private static final int DANGER_BG = Color.rgb(62, 30, 30);
    private static final Pattern FENCE = Pattern.compile("```[^\\n]*\\n?");
    private static final Pattern INLINE = Pattern.compile("`[^`\\n]+`|\\*\\*[^*\\n]+\\*\\*");
    private static final int VOICE_REQUEST = 34;

    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newFixedThreadPool(5);
    private final Map<String, JSONObject> inventories = new LinkedHashMap<>();
    private final Map<String, String> errors = new HashMap<>();
    private final Map<String, String> discovered = new HashMap<>();
    private final Set<String> fetching = new HashSet<>();
    private final List<Client.Machine> machines = new ArrayList<>();
    private final Set<String> favorites = new HashSet<>();
    private Client client;
    private boolean unlocked, authenticating;
    private boolean wear, visible, detailLoading;
    private LinearLayout content;
    private ScrollView scroll;
    private final List<String> ideTabs = List.of("claude","codex","antigravity");
    private final Set<String> expanded = new HashSet<>();
    private final Map<String,Integer> shown = new HashMap<>();
    private String ide = "claude";
    private float touchX,touchY;
    private String page = "Projetos", search = "", projectFilter = "";
    private Client.Machine selected;
    private JSONObject detail;
    private String sessionId = "";
    private int historyBefore;
    private Consumer<String> speechResult;
    private NsdManager.DiscoveryListener discovery;
    // Chat screen: built once per session; polls only replace the feed, never the composer.
    private LinearLayout chatList, composer;
    private ScrollView chatScroll;
    private EditText chatInput;
    private ImageButton chatSend, chatStop;
    private TextView chatTitle, chatMeta, chatNote;
    private String chatFor = "", feedVersion = "", optimistic;
    private boolean sending;
    private final Map<String, String> unsent = new HashMap<>();
    private long inventoryAt;
    private final Runnable refreshLoop = new Runnable() {
        public void run() {
            if (!visible) return;
            boolean chat = !sessionId.isEmpty();
            if (!chat || System.currentTimeMillis() - inventoryAt > 10_000) { inventoryAt = System.currentTimeMillis(); refresh(); }
            if (chat) loadDetail(false, null);
            boolean active = chat && (sending || (detail != null && (detail.optBoolean("running")
                || (detail.optJSONArray("pending") != null && detail.optJSONArray("pending").length() > 0))));
            ui.postDelayed(this, active ? 2_000 : wear ? 9_000 : 6_000);
        }
    };

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        wear = getPackageManager().hasSystemFeature(PackageManager.FEATURE_WATCH);
        client = new Client(this);
        machines.addAll(client.machines());
        favorites.addAll(getPreferences(MODE_PRIVATE).getStringSet("favorites", Set.of()));
        getWindow().setStatusBarColor(BACKGROUND);
        getWindow().setNavigationBarColor(BACKGROUND);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        // targetSdk 35 is edge-to-edge: draw behind the bars and pad with real insets (bars + keyboard).
        getWindow().setDecorFitsSystemWindows(false);
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
    }

    @Override protected void onResume() {
        super.onResume();
        if (!unlocked) {
            if (authenticating) return;
            android.app.KeyguardManager lock = (android.app.KeyguardManager)getSystemService(KEYGUARD_SERVICE);
            Intent challenge = lock.createConfirmDeviceCredentialIntent("Project OTG", "Desbloqueie para controlar seus PCs");
            if (challenge == null) {
                new AlertDialog.Builder(this).setMessage("Configure um PIN ou senha de bloqueio neste dispositivo para abrir o OTG.")
                    .setPositiveButton("Fechar", (d,w) -> finish()).setOnCancelListener(d -> finish()).show();
            } else {
                authenticating = true;
                startActivityForResult(challenge, 83);
            }
            return;
        }
        visible = true;
        discoverLan();
        ui.removeCallbacks(refreshLoop);
        ui.post(refreshLoop);
    }

    @Override protected void onPause() {
        visible = false;
        ui.removeCallbacks(refreshLoop);
        if (discovery != null) {
            try { ((NsdManager) getSystemService(NSD_SERVICE)).stopServiceDiscovery(discovery); } catch (RuntimeException ignored) {}
            discovery = null;
        }
        super.onPause();
    }

    @Override protected void onStop() {
        super.onStop();
        if (speechResult == null) unlocked = false;
    }

    @Override protected void onDestroy() {
        io.shutdownNow();
        super.onDestroy();
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (unlocked) handleLink(intent);
    }

    private void handleLink(Intent intent) {
        Uri link = intent.getData();
        if(link!=null && "otg-session".equals(link.getScheme()) && link.getPathSegments().size()==2){
            for(Client.Machine machine:machines)if(machine.id.equals(link.getPathSegments().get(0))){
                openSession(machine,link.getPathSegments().get(1),null);break;
            }
            intent.setData(null);return;
        }
        if (link != null && "otg".equals(link.getScheme())) {
            new AlertDialog.Builder(this).setTitle("Adicionar PC")
                .setMessage("Parear " + link.getQueryParameter("id") + " com este dispositivo?")
                .setNegativeButton("Cancelar", null).setPositiveButton("Parear", (d, w) -> pair(link)).show();
        }
    }

    private void discoverLan() {
        NsdManager nsd = (NsdManager) getSystemService(NSD_SERVICE);
        if (nsd == null || discovery != null) return;
        discovery = new NsdManager.DiscoveryListener() {
            public void onDiscoveryStarted(String type) {}
            public void onDiscoveryStopped(String type) {}
            public void onStartDiscoveryFailed(String type, int code) {}
            public void onStopDiscoveryFailed(String type, int code) {}
            public void onServiceLost(NsdServiceInfo service) {
                ui.post(() -> {
                    discovered.remove(service.getServiceName());
                    for (Client.Machine machine : machines) if (machine.id.equals(service.getServiceName())) machine.discovered = null;
                });
            }
            public void onServiceFound(NsdServiceInfo service) {
                try {
                    nsd.resolveService(service, new NsdManager.ResolveListener() {
                        public void onResolveFailed(NsdServiceInfo info, int code) {}
                        public void onServiceResolved(NsdServiceInfo info) {
                            if (info.getHost() == null) return;
                            String ip = info.getHost().getHostAddress();
                            if (ip == null || ip.contains("%")) return;
                            String address = "https://" + (ip.contains(":") ? "[" + ip + "]" : ip) + ":" + info.getPort();
                            ui.post(() -> {
                                discovered.put(info.getServiceName(), address);
                                for (Client.Machine machine : machines) {
                                    if (machine.id.equals(info.getServiceName()) && !machine.pin.isEmpty()) machine.discovered = address;
                                }
                            });
                        }
                    });
                } catch (RuntimeException ignored) {}
            }
        };
        try { nsd.discoverServices("_projectotg._tcp.", NsdManager.PROTOCOL_DNS_SD, discovery); }
        catch (RuntimeException ignored) { discovery = null; }
    }

    private interface Work<T> { T run() throws Exception; }

    private <T> void run(Work<T> work, Consumer<T> success, Consumer<Exception> failure) {
        if (isDestroyed()) return;
        io.execute(() -> {
            try {
                T result = work.run();
                ui.post(() -> { if (!isDestroyed()) success.accept(result); });
            } catch (Exception error) {
                ui.post(() -> { if (!isDestroyed()) failure.accept(error); });
            }
        });
    }

    private void error(Exception error) {
        notifyUser(error instanceof Client.Failure ? error.getMessage() : "Não foi possível conectar ao PC.");
    }

    private void notifyUser(String text) { Toast.makeText(this, text, Toast.LENGTH_LONG).show(); }

    private void refresh() {
        for (Client.Machine machine : machines) {
            if (!fetching.add(machine.id)) continue;
            run(() -> client.get(machine, "/v1/inventory"), snapshot -> {
                fetching.remove(machine.id);
                if(!machines.contains(machine))return;
                JSONObject old = inventories.put(machine.id, snapshot);
                SessionAlerts.observe(this,machine,snapshot);
                boolean recovered = errors.remove(machine.id) != null;
                if (sessionId.isEmpty() && (recovered || old == null || !old.toString().equals(snapshot.toString()))) render();
            }, failure -> {
                fetching.remove(machine.id);
                if(!machines.contains(machine))return;
                String text = failure instanceof Client.Failure ? failure.getMessage() : "Sem conexão";
                String old = errors.put(machine.id, text);
                if (sessionId.isEmpty() && !text.equals(old)) render();
            });
        }
    }

    private JSONObject inventory(Client.Machine machine) {
        JSONObject snapshot = inventories.get(machine.id);
        return snapshot == null ? new JSONObject() : snapshot;
    }

    private void render() {
        if (!sessionId.isEmpty()) { renderChat(); return; }
        chatFor = ""; chatList = null;
        int offset = scroll == null ? 0 : scroll.getScrollY();
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(BACKGROUND);
        scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setVerticalScrollBarEnabled(!wear);
        content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        int side = wear ? roundInset() : dp(16);
        content.setPadding(side, dp(wear ? 26 : 12), side, dp(wear ? 40 : 24));
        scroll.addView(content);
        root.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
        insets(root);
        setContentView(root);
        renderHome();
        ScrollView rendered = scroll;
        if (offset != 0) rendered.post(() -> rendered.scrollTo(0, offset));
        if (wear) rendered.requestFocus();
    }

    private int roundInset() {
        return getResources().getConfiguration().isScreenRound()
            ? Math.round(getResources().getDisplayMetrics().widthPixels * 0.09f) : dp(12);
    }

    private void insets(View root) {
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            android.graphics.Insets ime = insets.getInsets(WindowInsets.Type.ime());
            view.setPadding(bars.left, bars.top, bars.right, Math.max(bars.bottom, ime.bottom));
            if (ime.bottom > 0 && chatScroll != null) chatScroll.post(this::scrollToEnd);
            return WindowInsets.CONSUMED;
        });
        root.requestApplyInsets();
    }

    @Override public boolean dispatchTouchEvent(android.view.MotionEvent event) {
        if (event.getActionMasked()==android.view.MotionEvent.ACTION_DOWN) {
            touchX=event.getX(); touchY=event.getY();
        } else if (unlocked && sessionId.isEmpty() && event.getActionMasked()==android.view.MotionEvent.ACTION_UP) {
            float dx=event.getX()-touchX, dy=event.getY()-touchY;
            if (Math.abs(dx)>dp(48) && Math.abs(dx)>2*Math.abs(dy)) {
                int index=ideTabs.indexOf(ide)+(dx<0?1:-1);
                if(index>=0 && index<ideTabs.size()) {
                    android.view.MotionEvent cancel=android.view.MotionEvent.obtain(event);
                    cancel.setAction(android.view.MotionEvent.ACTION_CANCEL);
                    super.dispatchTouchEvent(cancel); cancel.recycle();
                    ide=ideTabs.get(index); render(); return true;
                }
            }
        }
        return super.dispatchTouchEvent(event);
    }

    // ---------- Home ----------

    private void renderHome() {
        LinearLayout top = group(content, LinearLayout.HORIZONTAL);
        top.setGravity(Gravity.CENTER_VERTICAL);
        TextView title = text(wear ? "OTG" : "Project OTG", TEXT, wear ? 20 : 26);
        title.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
        if (wear) { title.setGravity(Gravity.CENTER); top.setGravity(Gravity.CENTER); }
        top.addView(title, new LinearLayout.LayoutParams(wear ? -2 : 0, -2, wear ? 0 : 1));
        if (!wear) top.addView(iconButton("otg_more", "Mais opções", this::moreMenu, TEXT, Color.TRANSPARENT, 44));
        if (machines.isEmpty()) {
            label(content,client.hasLogin()?"Nenhum PC cadastrado no servidor.":"Entre com a senha do site ou pareie um PC.",MUTED);
            button(content,"Entrar com a senha do site",this::loginDialog,true);
            if(client.hasLogin())button(content,"Sair da conta",this::logout,false);
            button(content,"Parear por código",this::pairDialog,false);
            companionButton();
            return;
        }
        if (wear) {
            button(content, agentName(ide) + "  ›", () -> { ide = ideTabs.get((ideTabs.indexOf(ide) + 1) % 3); render(); }, false);
        } else {
            LinearLayout tabs = segmented(content);
            for (String id : ideTabs) segment(tabs, id.equals("claude") ? "Claude" : agentName(id), ide.equals(id), () -> { ide = id; render(); });
        }
        LinearLayout pages = segmented(content);
        segment(pages, "Sessões", !page.equals("Pendências"), () -> { page = "Projetos"; projectFilter = ""; render(); });
        segment(pages, "Pendências" + pendingCount(), page.equals("Pendências"), () -> { page = "Pendências"; projectFilter = ""; render(); });
        if (!search.isEmpty()) button(content, "Busca: " + search + "  ✕", () -> { search = ""; render(); }, false);
        for (Client.Machine machine : machines) renderMachine(machine);
        if (page.equals("Pendências")) renderFavorites();
        if (wear) {
            button(content, "Comando de voz", () -> speak(this::interpret), false);
            button(content, "Mais opções", this::moreMenu, false);
        }
    }

    private String pendingCount() {
        int count = 0;
        for (Client.Machine machine : machines) {
            JSONArray pending = inventory(machine).optJSONArray("pending");
            if (pending != null) count += pending.length();
        }
        return count == 0 ? "" : " · " + count;
    }

    private void moreMenu() {
        List<String> labels = new ArrayList<>();
        List<Runnable> actions = new ArrayList<>();
        labels.add("Comando de voz"); actions.add(() -> speak(this::interpret));
        labels.add("Buscar sessões"); actions.add(this::searchDialog);
        labels.add(SessionAlerts.enabled(this) ? "Desativar notificações" : "Ativar notificações"); actions.add(this::toggleAlerts);
        labels.add(client.hasLogin() ? "Renovar login" : "Entrar com a senha do site"); actions.add(this::loginDialog);
        if (client.hasLogin()) { labels.add("Sair da conta"); actions.add(this::logout); }
        labels.add("Parear por código"); actions.add(this::pairDialog);
        if (!machines.isEmpty()) {
            labels.add("Integrações e aprovações"); actions.add(() -> choose("Escolher PC", machines, m -> m.name, this::settings));
            labels.add("Gerenciar PCs"); actions.add(this::manage);
        }
        if (client.bridgeAvailable()) {
            if (wear) { labels.add("Usar celular pareado"); actions.add(this::useCompanion); }
            else {
                boolean enabled = Client.phoneSharing(this);
                labels.add(enabled ? "Desconectar relógio" : "Permitir relógio pareado");
                actions.add(() -> confirm(enabled ? "Desconectar relógio?" : "Permitir relógio pareado?",
                    enabled ? "O relógio deixará de usar a conexão deste celular." : "O relógio poderá operar os PCs pareados neste celular.",
                    () -> { Client.phoneSharing(this, !enabled); render(); }));
            }
        }
        new AlertDialog.Builder(this).setItems(labels.toArray(new String[0]), (d, which) -> actions.get(which).run()).show();
    }

    private void toggleAlerts() {
        if(SessionAlerts.enabled(this)){SessionAlerts.enable(this,false);render();return;}
        if(android.os.Build.VERSION.SDK_INT>=33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED){
            requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS},84);return;
        }
        SessionAlerts.enable(this,true);render();
    }

    @Override public void onRequestPermissionsResult(int request,String[] permissions,int[] grants){
        super.onRequestPermissionsResult(request,permissions,grants);
        if(request==84 && grants.length>0 && grants[0]==PackageManager.PERMISSION_GRANTED){SessionAlerts.enable(this,true);render();}
    }

    private void useCompanion() {
        run(() -> {
            List<Client.Machine> paired = client.companionMachines();
            for (Client.Machine machine : paired) {
                boolean direct = client.machines().stream().anyMatch(pc -> pc.id.equals(machine.id) && !pc.viaPhone);
                if (!direct) client.save(machine);
            }
            return client.machines();
        }, paired -> {
            machines.clear(); machines.addAll(paired); render(); refresh();
            if (paired.isEmpty()) notifyUser("Pareie pelo menos um PC no celular.");
        }, this::error);
    }

    private void companionButton() {
        if (!client.bridgeAvailable()) return;
        if (wear) button(content, "Usar celular pareado", this::useCompanion, false);
        else {
            boolean enabled = Client.phoneSharing(this);
            button(content, enabled ? "Desconectar relógio" : "Permitir relógio pareado", () -> confirm(
                enabled ? "Desconectar relógio?" : "Permitir relógio pareado?",
                enabled ? "O relógio deixará de usar a conexão deste celular." : "O relógio poderá operar os PCs pareados neste celular.",
                () -> { Client.phoneSharing(this, !enabled); render(); }), false);
        }
    }

    private void renderFavorites() {
        if (favorites.isEmpty()) return;
        sectionTitle(content, "Favoritos");
        for (Client.Machine machine : machines) for (JSONObject project : Client.list(inventory(machine).optJSONArray("projects"))) {
            if (favorites.contains(projectKey(machine, project))) {
                button(content, project.optString("name") + " · " + machine.name, () -> chooseProject(machine, project), false);
            }
        }
    }

    private void renderMachine(Client.Machine machine) {
        JSONObject data = inventory(machine);
        String problem = errors.get(machine.id);
        LinearLayout head = group(content, LinearLayout.HORIZONTAL);
        head.setGravity(Gravity.CENTER_VERTICAL);
        head.setPadding(0, dp(10), 0, dp(2));
        head.addView(dot(problem != null ? DANGER : inventories.containsKey(machine.id) ? ACCENT : MUTED));
        TextView name = text(machine.name + (problem == null ? "" : " · offline"), MUTED, 13);
        name.setPadding(dp(8), 0, 0, 0);
        name.setTypeface(null, Typeface.BOLD);
        name.setAllCaps(true);
        name.setLetterSpacing(0.06f);
        head.addView(name);
        if (problem != null) {
            label(content,problem,MUTED);
            if(machine.account && problem.startsWith("Sessão expirada")){
                button(content,"Entrar novamente",this::loginDialog,true);
                return;
            }
        }
        if (!inventories.containsKey(machine.id)) {
            if (problem == null) label(content, "Conectando…", MUTED);
            return;
        }
        List<JSONObject> sessions = Client.list(data.optJSONArray("sessions"));
        if (page.equals("Pendências")) {
            List<JSONObject> pending = Client.list(data.optJSONArray("pending"));
            int matching=0;
            for (JSONObject entry : pending) {
                JSONObject session = find(sessions, entry.optString("session"));
                if(session!=null && !ide.equals(session.optString("agent"))) continue;
                matching++;
                String project = session == null ? "" : projectName(machine, session.optString("project"));
                sessionRow(content, entry.optString("title"), project, WARN, () -> openSession(machine, entry.optString("session"), null));
            }
            if(matching==0)label(content,"Nada aguardando resposta em " + agentName(ide) + ".",MUTED);
            return;
        }
        List<JSONObject> projectList=Client.list(data.optJSONArray("projects"));
        button(content,"Nova sessão",()->choose("Escolher projeto",projectList,p->p.optString("name"),p->start(machine,p,ide,"")),true);
        int visibleProjects = 0;
        for(JSONObject project:projectList) {
            String key=projectKey(machine,project);
            if(!projectFilter.isEmpty() && !projectFilter.equals(key))continue;
            List<JSONObject> rows=new ArrayList<>();
            for(JSONObject session:sessions) {
                if(ide.equals(session.optString("agent")) && project.optString("id").equals(session.optString("project"))
                    && (search.isEmpty() || normalize(caption(machine,session)).contains(normalize(search))))rows.add(session);
            }
            if(rows.isEmpty())continue;
            visibleProjects++;
            rows.sort((left,right)->Long.compare(right.optLong("updated"),left.optLong("updated")));
            boolean open=expanded.contains(key) || !search.isEmpty() || !projectFilter.isEmpty();
            LinearLayout card = card(content);
            LinearLayout header = new LinearLayout(this);
            header.setOrientation(LinearLayout.HORIZONTAL);
            header.setGravity(Gravity.CENTER_VERTICAL);
            header.setMinimumHeight(dp(48));
            header.setPadding(dp(14), dp(4), dp(8), dp(4));
            header.setBackground(ripple(Color.TRANSPARENT, 0, 14));
            header.setOnClickListener(v -> { if(!expanded.add(key))expanded.remove(key); render(); });
            TextView projectName = text(project.optString("name"), TEXT, wear ? 14 : 16);
            projectName.setTypeface(null, Typeface.BOLD);
            projectName.setSingleLine(true); projectName.setEllipsize(TextUtils.TruncateAt.END);
            header.addView(projectName, new LinearLayout.LayoutParams(0, -2, 1));
            TextView count = text(String.valueOf(rows.size()), MUTED, 12);
            count.setPadding(dp(8), dp(2), dp(8), dp(2));
            count.setBackground(rounded(SURFACE_2, 0, 99));
            header.addView(count);
            ImageView chevron = new ImageView(this);
            chevron.setImageResource(drawable(open ? "otg_chevron_down" : "otg_chevron_right"));
            chevron.setImageTintList(ColorStateList.valueOf(MUTED));
            header.addView(chevron, new LinearLayout.LayoutParams(dp(28), dp(20)));
            card.addView(header);
            if(!open)continue;
            LinearLayout panel=new LinearLayout(this);
            panel.setOrientation(LinearLayout.VERTICAL);
            panel.setPadding(dp(6),0,dp(6),dp(8));
            card.addView(panel);
            int limit=getPreferences(MODE_PRIVATE).getInt("limit/"+key,wear?3:5);
            String listKey=key+"/"+ide;
            int count2=shown.getOrDefault(listKey,limit);
            for(JSONObject row:rows.subList(0,Math.min(count2,rows.size()))) {
                String status = row.optString("status");
                sessionRow(panel, row.optString("title"), statusLabel(status), statusColor(status), () -> openSession(machine,row.optString("id"),null));
            }
            if(rows.size()>count2)button(panel,"Ver mais ("+(rows.size()-count2)+")",()->{shown.put(listKey,count2+limit);render();},false);
            LinearLayout actions = group(panel, LinearLayout.HORIZONTAL);
            button(actions,"Escrever prompt",()->start(machine,project,ide,""),true);
            if (!wear) button(actions,"Opções",()->chooseProject(machine,project),false);
        }
        if (visibleProjects == 0) label(content, search.isEmpty() ? "Nenhuma sessão de " + agentName(ide) + " ainda. Use Nova sessão." : "Nada encontrado.", MUTED);
        if(!projectFilter.isEmpty())button(content,"Todos os projetos",()->{projectFilter="";render();},false);
    }

    private void sessionRow(LinearLayout parent, String title, String subtitle, int tone, Runnable click) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setMinimumHeight(dp(wear ? 48 : 52));
        row.setPadding(dp(10), dp(6), dp(10), dp(6));
        row.setBackground(ripple(BACKGROUND, 0, 12));
        row.setOnClickListener(v -> click.run());
        row.addView(dot(tone));
        LinearLayout texts = new LinearLayout(this);
        texts.setOrientation(LinearLayout.VERTICAL);
        texts.setPadding(dp(10), 0, 0, 0);
        TextView main = text(title.isEmpty() ? "Sem título" : title, TEXT, wear ? 14 : 15);
        main.setMaxLines(wear ? 2 : 1); main.setEllipsize(TextUtils.TruncateAt.END);
        texts.addView(main);
        if (!subtitle.isEmpty()) texts.addView(text(subtitle, MUTED, 12));
        row.addView(texts, new LinearLayout.LayoutParams(0, -2, 1));
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, -2);
        params.setMargins(0, dp(3), 0, dp(3));
        parent.addView(row, params);
    }

    // ---------- Chat ----------

    private void renderChat() {
        if (chatList == null || !sessionId.equals(chatFor)) buildChat();
        updateChat();
    }

    private void buildChat() {
        chatFor = sessionId; feedVersion = ""; optimistic = null; sending = false;
        int side = wear ? roundInset() : dp(8);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(BACKGROUND);

        LinearLayout header = new LinearLayout(this);
        header.setOrientation(LinearLayout.HORIZONTAL);
        header.setGravity(Gravity.CENTER_VERTICAL);
        int headerSide = wear && getResources().getConfiguration().isScreenRound() ? Math.round(getResources().getDisplayMetrics().widthPixels * 0.17f) : side;
        header.setPadding(headerSide, dp(wear ? 16 : 6), headerSide, dp(wear ? 2 : 6));
        if (!wear) header.addView(iconButton("otg_back", "Voltar", this::back, TEXT, Color.TRANSPARENT, 44));
        LinearLayout titles = new LinearLayout(this);
        titles.setOrientation(LinearLayout.VERTICAL);
        titles.setPadding(dp(wear ? 0 : 4), 0, dp(4), 0);
        chatTitle = text("Sessão", TEXT, wear ? 13 : 16);
        chatTitle.setTypeface(null, Typeface.BOLD);
        chatTitle.setSingleLine(true); chatTitle.setEllipsize(TextUtils.TruncateAt.END);
        chatMeta = text("Carregando…", MUTED, 12);
        chatMeta.setSingleLine(true); chatMeta.setEllipsize(TextUtils.TruncateAt.END);
        if (wear) { chatTitle.setGravity(Gravity.CENTER); chatMeta.setGravity(Gravity.CENTER); }
        titles.addView(chatTitle); titles.addView(chatMeta);
        header.addView(titles, new LinearLayout.LayoutParams(0, -2, 1));
        chatStop = iconButton("otg_stop", "Interromper", () -> {
            JSONObject session = detail == null ? null : detail.optJSONObject("session");
            if (session != null) interrupt(selected, session);
        }, DANGER, Color.TRANSPARENT, wear ? 36 : 44);
        chatStop.setVisibility(View.GONE);
        header.addView(chatStop);
        root.addView(header);
        View divider = new View(this); divider.setBackgroundColor(BORDER);
        if (!wear) root.addView(divider, new LinearLayout.LayoutParams(-1, 1));

        chatScroll = new ScrollView(this);
        chatScroll.setFillViewport(true);
        chatScroll.setVerticalScrollBarEnabled(!wear);
        chatList = new LinearLayout(this);
        chatList.setOrientation(LinearLayout.VERTICAL);
        chatList.setPadding(side + dp(wear ? 0 : 4), dp(10), side + dp(wear ? 0 : 4), dp(10));
        chatScroll.addView(chatList);
        root.addView(chatScroll, new LinearLayout.LayoutParams(-1, 0, 1));

        composer = new LinearLayout(this);
        composer.setOrientation(LinearLayout.VERTICAL);
        int composerSide = wear && getResources().getConfiguration().isScreenRound() ? Math.round(getResources().getDisplayMetrics().widthPixels * 0.13f) : side;
        composer.setPadding(composerSide, dp(4), composerSide, dp(wear ? 22 : 8));
        composer.setBackgroundColor(BACKGROUND);
        chatNote = text("", MUTED, 12);
        chatNote.setPadding(dp(6), 0, dp(6), dp(4));
        chatNote.setVisibility(View.GONE);
        composer.addView(chatNote);
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.BOTTOM);
        // Wear: the system keyboard already offers voice dictation, so the row keeps only input + send.
        chatInput = new EditText(this);
        chatInput.setTextColor(TEXT);
        chatInput.setHintTextColor(MUTED);
        chatInput.setTextSize(wear ? 13 : 16);
        chatInput.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
        chatInput.setMaxLines(wear ? 2 : 6);
        chatInput.setHyphenationFrequency(android.text.Layout.HYPHENATION_FREQUENCY_NONE);
        chatInput.setMinHeight(dp(wear ? 40 : 48));
        chatInput.setPadding(dp(wear ? 12 : 16), dp(wear ? 8 : 10), dp(wear ? 12 : 16), dp(wear ? 8 : 10));
        chatInput.setBackground(rounded(SURFACE, BORDER, 24));
        chatInput.setText(unsent.getOrDefault(sessionId, ""));
        chatInput.addTextChangedListener(new TextWatcher() {
            public void beforeTextChanged(CharSequence s, int a, int b, int c) {}
            public void onTextChanged(CharSequence s, int a, int b, int c) {}
            public void afterTextChanged(Editable value) { unsent.put(chatFor, value.toString()); sendState(); }
        });
        LinearLayout.LayoutParams inputParams = new LinearLayout.LayoutParams(0, -2, 1);
        inputParams.setMargins(dp(wear ? 4 : 0), 0, dp(6), 0);
        row.addView(chatInput, inputParams);
        chatSend = iconButton("otg_send", "Enviar", this::sendChat, ACCENT_INK, ACCENT, wear ? 40 : 48);
        row.addView(chatSend);
        composer.addView(row);
        root.addView(composer);
        insets(root);
        setContentView(root);
        content = root;
        if (wear) chatScroll.requestFocus();
    }

    private boolean forkMode(JSONObject session) {
        return session.optBoolean("external") && !session.optBoolean("hook")
            && "ativa fora do OTG".equals(session.optString("status")) && "claude".equals(session.optString("agent"));
    }

    private void sendState() {
        if (chatSend == null) return;
        boolean blocked = sending || detail == null || detail.optBoolean("running") || chatInput.getText().toString().trim().isEmpty();
        chatSend.setEnabled(!blocked);
        chatSend.setAlpha(blocked ? 0.4f : 1f);
    }

    private void updateChat() {
        JSONObject session = detail == null ? null : detail.optJSONObject("session");
        String problem = selected == null ? null : errors.get(selected.id);
        if (session == null) {
            chatMeta.setText(problem == null ? "Carregando…" : problem);
            sendState();
            return;
        }
        boolean running = detail.optBoolean("running");
        String status = session.optString("status");
        chatTitle.setText(session.optString("title"));
        chatMeta.setText(problem != null ? "Sem conexão · " + problem
            : statusLabel(status) + " · " + selected.name + " · " + agentName(session.optString("agent")));
        chatMeta.setTextColor(problem != null ? DANGER : running ? BUSY : MUTED);
        chatStop.setVisibility(running ? View.VISIBLE : View.GONE);
        boolean hook = session.optBoolean("hook"), fork = forkMode(session);
        composer.setVisibility(hook ? View.GONE : View.VISIBLE);
        String note = running ? "O agente está respondendo…"
            : fork ? "Aberta no terminal do PC. Enviar cria uma cópia desta conversa."
            : session.optBoolean("external") ? "Histórico do PC. Enviar continua esta conversa." : "";
        chatNote.setText(note);
        chatNote.setVisibility(note.isEmpty() || wear && running ? View.GONE : View.VISIBLE);
        chatInput.setHint(fork ? "Continuar em cópia…" : wear ? "Responder" : "Mensagem para " + agentName(session.optString("agent")));
        chatSend.setImageResource(drawable(fork ? "otg_fork" : "otg_send"));
        sendState();

        String version = detail.toString() + "|" + optimistic;
        if (version.equals(feedVersion)) return;
        feedVersion = version;
        boolean stick = nearEnd();
        chatList.removeAllViews();
        if (detail.optInt("before") > 0) button(chatList, "Mensagens anteriores", () -> { historyBefore = detail.optInt("before"); feedVersion = ""; loadDetail(true, null); }, false);
        if (historyBefore > 0) button(chatList, "Voltar às mais recentes", () -> { historyBefore = 0; feedVersion = ""; loadDetail(true, null); }, false);
        List<JSONObject> messages = Client.list(detail.optJSONArray("messages"));
        String lastRole = null; StringBuilder merged = null; List<String[]> items = new ArrayList<>();
        for (JSONObject message : messages) {
            String role = message.optString("role");
            if (message.optBoolean("part") && merged != null && role.equals(lastRole)) { merged.append(message.optString("text")); continue; }
            if (merged != null) items.add(new String[] { lastRole, merged.toString() });
            lastRole = role; merged = new StringBuilder(message.optString("text"));
        }
        if (merged != null) items.add(new String[] { lastRole, merged.toString() });
        if (items.isEmpty() && optimistic == null) {
            TextView empty = text("Envie a primeira mensagem para começar.", MUTED, 14);
            empty.setGravity(Gravity.CENTER); empty.setPadding(0, dp(40), 0, 0);
            chatList.addView(empty, new LinearLayout.LayoutParams(-1, -2));
        }
        for (String[] item : items) chatList.addView(bubble(item[0], item[1], false));
        if (optimistic != null) chatList.addView(bubble("user", optimistic, true));
        String draft = detail.isNull("draft") ? "" : detail.optString("draft");
        if (!draft.isEmpty()) chatList.addView(bubble("assistant", draft + " ▍", false));
        else if (running || optimistic != null) chatList.addView(bubble("assistant", "…", false));
        for (JSONObject pending : Client.list(detail.optJSONArray("pending"))) chatList.addView(pendingCard(pending));
        if (stick) chatScroll.post(this::scrollToEnd);
    }

    private boolean nearEnd() {
        return chatScroll == null || chatList.getHeight() - (chatScroll.getScrollY() + chatScroll.getHeight()) < dp(160);
    }

    private void scrollToEnd() {
        if (chatScroll != null && chatList != null) chatScroll.scrollTo(0, Math.max(0, chatList.getHeight() - chatScroll.getHeight()));
    }

    private View bubble(String role, String body, boolean pendingSend) {
        int max = Math.round(getResources().getDisplayMetrics().widthPixels * (wear ? 0.86f : 0.8f));
        LinearLayout wrap = new LinearLayout(this);
        wrap.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams outer = new LinearLayout.LayoutParams(-1, -2);
        outer.setMargins(0, dp(role.equals("tool") ? 1 : 4), 0, dp(role.equals("tool") ? 1 : 4));
        wrap.setLayoutParams(outer);
        if (role.equals("tool")) {
            wrap.setGravity(Gravity.CENTER_VERTICAL);
            wrap.setPadding(dp(4), 0, dp(4), 0);
            ImageView glyph = new ImageView(this);
            glyph.setImageResource(drawable("otg_tool"));
            glyph.setImageTintList(ColorStateList.valueOf(MUTED));
            wrap.addView(glyph, new LinearLayout.LayoutParams(dp(14), dp(14)));
            TextView line = text(body, MUTED, 12);
            line.setTypeface(Typeface.MONOSPACE);
            line.setSingleLine(true); line.setEllipsize(TextUtils.TruncateAt.END);
            line.setPadding(dp(6), 0, 0, 0);
            wrap.addView(line, new LinearLayout.LayoutParams(0, -2, 1));
            return wrap;
        }
        if (role.equals("system")) {
            TextView line = text(body, DANGER, 13);
            line.setPadding(dp(12), dp(8), dp(12), dp(8));
            line.setBackground(rounded(DANGER_BG, 0, 12));
            wrap.addView(line, new LinearLayout.LayoutParams(-1, -2));
            return wrap;
        }
        boolean user = role.equals("user");
        wrap.setGravity(user ? Gravity.END : Gravity.START);
        LinearLayout bubble = new LinearLayout(this);
        bubble.setOrientation(LinearLayout.VERTICAL);
        bubble.setPadding(dp(12), dp(8), dp(12), dp(8));
        GradientDrawable shape = rounded(user ? USER_BUBBLE : SURFACE, user ? 0 : BORDER, 18);
        float r = dp(18), small = dp(5);
        shape.setCornerRadii(user ? new float[] { r, r, r, r, small, small, r, r } : new float[] { r, r, r, r, r, r, small, small });
        bubble.setBackground(shape);
        if (pendingSend) bubble.setAlpha(0.6f);
        if (user) bubble.addView(messageText(body, max, false));
        else {
            Matcher fence = FENCE.matcher(body);
            int at = 0; boolean code = false;
            while (true) {
                boolean found = fence.find();
                String part = body.substring(at, found ? fence.start() : body.length());
                if (!part.trim().isEmpty() || code) bubble.addView(code ? codeBlock(part, max) : messageText(part.replaceAll("^\\n+|\\n+$", ""), max, true));
                if (!found) break;
                at = fence.end(); code = !code;
            }
        }
        wrap.addView(bubble, new LinearLayout.LayoutParams(-2, -2));
        return wrap;
    }

    private TextView messageText(String body, int max, boolean rich) {
        TextView view = text("", TEXT, wear ? 14 : 15);
        view.setMaxWidth(max - dp(24));
        view.setLineSpacing(0, 1.15f);
        view.setTextIsSelectable(!wear);
        if (!rich) { view.setText(body); return view; }
        SpannableStringBuilder out = new SpannableStringBuilder();
        Matcher inline = INLINE.matcher(body);
        int at = 0;
        while (inline.find()) {
            out.append(body, at, inline.start());
            String token = inline.group();
            int start = out.length();
            if (token.startsWith("**")) {
                out.append(token, 2, token.length() - 2);
                out.setSpan(new StyleSpan(Typeface.BOLD), start, out.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            } else {
                out.append(token, 1, token.length() - 1);
                out.setSpan(new TypefaceSpan("monospace"), start, out.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
                out.setSpan(new BackgroundColorSpan(SURFACE_2), start, out.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            }
            at = inline.end();
        }
        out.append(body, at, body.length());
        view.setText(out);
        return view;
    }

    private View codeBlock(String code, int max) {
        TextView view = text(code.replaceAll("\\n+$", ""), TEXT, wear ? 12 : 13);
        view.setTypeface(Typeface.MONOSPACE);
        view.setMaxWidth(max - dp(24));
        view.setTextIsSelectable(!wear);
        view.setPadding(dp(10), dp(8), dp(10), dp(8));
        view.setBackground(rounded(BACKGROUND, BORDER, 10));
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-2, -2);
        params.setMargins(0, dp(6), 0, dp(6));
        view.setLayoutParams(params);
        return view;
    }

    private View pendingCard(JSONObject pending) {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setPadding(dp(12), dp(10), dp(12), dp(10));
        card.setBackground(rounded(SURFACE, WARN, 14));
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, -2);
        params.setMargins(0, dp(8), 0, dp(8));
        card.setLayoutParams(params);
        LinearLayout head = new LinearLayout(this);
        head.setGravity(Gravity.CENTER_VERTICAL);
        ImageView glyph = new ImageView(this);
        glyph.setImageResource(drawable("otg_help"));
        glyph.setImageTintList(ColorStateList.valueOf(WARN));
        head.addView(glyph, new LinearLayout.LayoutParams(dp(18), dp(18)));
        TextView title = text(pending.optString("title", "Pergunta"), TEXT, 15);
        title.setTypeface(null, Typeface.BOLD);
        title.setPadding(dp(8), 0, 0, 0);
        head.addView(title, new LinearLayout.LayoutParams(0, -2, 1));
        card.addView(head);
        String id = pending.optString("id");
        Client.Machine machine = selected;
        Consumer<JSONObject> decide = data -> post(machine, "/v1/decision", data, result -> { feedVersion = ""; loadDetail(false, null); });
        String kind = pending.optString("kind");
        if (kind.equals("permission")) {
            if (!pending.optString("detail").isEmpty()) {
                TextView detailView = text(pending.optString("detail"), MUTED, 12);
                detailView.setTypeface(Typeface.MONOSPACE);
                detailView.setMaxLines(wear ? 4 : 8); detailView.setEllipsize(TextUtils.TruncateAt.END);
                detailView.setPadding(0, dp(6), 0, dp(4));
                card.addView(detailView);
            }
            for (JSONObject option : Client.list(pending.optJSONArray("options"))) {
                boolean allow = (option.optString("id") + option.optString("label")).toLowerCase(Locale.ROOT).matches(".*(allow|accept|aprov).*");
                button(card, option.optString("label"), () -> decide.accept(Client.json("pending", id, "option", option.optString("id"))), allow);
            }
            button(card, "Negar pedido", () -> decide.accept(Client.json("pending", id, "cancelled", true)), false);
            return card;
        }
        List<JSONObject> questions = Client.list(pending.optJSONArray("questions"));
        if (kind.equals("question") && questions.size() == 1 && !questions.get(0).optBoolean("multiSelect")) {
            JSONObject question = questions.get(0);
            if (!question.optString("question").equals(pending.optString("title"))) label(card, question.optString("question"), TEXT);
            for (JSONObject option : Client.list(question.optJSONArray("options"))) {
                String label = option.optString("label");
                button(card, label, () -> decide.accept(Client.json("pending", id, "answers", Client.json(question.optString("question"), label))), false);
            }
            button(card, "Outra resposta", () -> showPending(pending, ""), false);
        } else button(card, "Responder", () -> showPending(pending, ""), true);
        return card;
    }

    private void sendChat() {
        JSONObject session = detail == null ? null : detail.optJSONObject("session");
        String text = chatInput.getText().toString().trim();
        if (session == null || text.isEmpty() || sending || detail.optBoolean("running")) return;
        boolean external = session.optBoolean("external"), fork = forkMode(session);
        Client.Machine machine = selected;
        String id = sessionId;
        Runnable go = () -> {
            sending = true; optimistic = text;
            chatInput.setText(""); unsent.remove(id);
            updateChat(); chatScroll.post(this::scrollToEnd);
            JSONObject body = external
                ? Client.json("session", id, "text", text, "closedOnPc", true, "fork", fork)
                : Client.json("session", id, "text", text);
            run(() -> client.post(machine, external ? "/v1/resume" : "/v1/message", body), result -> {
                sending = false;
                if (wear) getWindow().getDecorView().performHapticFeedback(android.view.HapticFeedbackConstants.CONFIRM);
                if (external) { optimistic = null; openSession(machine, result.optJSONObject("session").optString("id"), null); return; }
                if (!id.equals(sessionId)) return;
                try { detail.put("running", true); } catch (Exception ignored) {}
                optimistic = null; feedVersion = "";
                updateChat();
                loadDetail(false, null);
            }, failure -> {
                sending = false; optimistic = null;
                if (id.equals(sessionId) && chatInput != null) { chatInput.setText(text); chatInput.setSelection(text.length()); }
                feedVersion = "";
                if (id.equals(sessionId)) updateChat();
                error(failure);
            });
        };
        if (external && !fork && "atividade desconhecida".equals(session.optString("status"))) {
            confirm("Continuar conversa", "Confirme que nenhum turno está em execução na IDE.", go);
        } else go.run();
    }

    private static String statusLabel(String status) {
        switch (status) {
            case "em execução": return "Respondendo";
            case "aguardando": return "Aguardando você";
            case "pronta": return "Pronta";
            case "interrompida": return "Interrompida";
            case "erro": return "Erro";
            case "ativa fora do OTG": return "Aberta no terminal";
            case "histórico local": case "atividade desconhecida": return "Histórico";
            default: return status;
        }
    }

    private static int statusColor(String status) {
        switch (status) {
            case "em execução": return BUSY;
            case "aguardando": return WARN;
            case "erro": return DANGER;
            case "ativa fora do OTG": return ACCENT;
            default: return MUTED;
        }
    }

    private void back() {
        sessionId = ""; detail = null; selected = null; detailLoading = false; chatList = null; chatScroll = null;
        render(); refresh();
    }

    @Override public void onBackPressed() {
        if (!sessionId.isEmpty()) back();
        else super.onBackPressed();
    }

    private void openSession(Client.Machine machine, String id, Consumer<JSONObject> after) {
        historyBefore=0; selected = machine; sessionId = id; detail = null; detailLoading = false; chatList = null;
        loadDetail(true, after);
        render();
    }

    private void loadDetail(boolean showError, Consumer<JSONObject> after) {
        if (detailLoading || selected == null || sessionId.isEmpty()) return;
        String requested = sessionId;
        Client.Machine machine = selected;
        detailLoading = true;
        String path="/v1/sessions/"+requested+(historyBefore==0?"":"/before/"+historyBefore);
        run(() -> client.get(machine, path), result -> {
            if (!requested.equals(sessionId) || selected != machine) return;
            detailLoading = false;
            boolean recovered = errors.remove(machine.id) != null;
            boolean changed = detail == null || !detail.toString().equals(result.toString());
            detail = result;
            if (changed || recovered) render();
            if (after != null) after.accept(result);
        }, failure -> {
            if (!requested.equals(sessionId) || selected != machine) return;
            detailLoading = false;
            String message = failure instanceof Client.Failure ? failure.getMessage() : "Sem conexão";
            if (!message.equals(errors.put(machine.id, message))) render();
            if (showError) error(failure);
        });
    }

    private void loginDialog() {
        LinearLayout form=form();
        EditText server=field(form,"Servidor HTTPS",client.loginServer(),false);
        server.setVisibility(View.GONE);
        button(form,client.loginServer(),()->server.setVisibility(View.VISIBLE),false);
        EditText password=field(form,"Senha do site","",false);
        password.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_PASSWORD);
        password.setSingleLine(true);
        AlertDialog dialog=new AlertDialog.Builder(this).setTitle("Entrar no OTG").setView(wrap(form))
            .setNegativeButton("Cancelar",null).setPositiveButton("Entrar",null).create();
        dialog.show();
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v->{
            String value=text(password),address=text(server);
            if(value.isEmpty()){password.setError("Digite a senha do site.");return;}
            v.setEnabled(false);
            run(()->client.login(address,value),list->{
                password.setText("");dialog.dismiss();reloadMachines(list);
            },failure->{
                v.setEnabled(true);
                password.setError(failure instanceof Client.Failure?failure.getMessage():"Não foi possível acessar o servidor.");
            });
        });
    }

    private void reloadMachines(List<Client.Machine> list) {
        inventories.clear();errors.clear();
        machines.clear();machines.addAll(list);
        selected=null;sessionId="";detail=null;
        render();refresh();
    }

    private void logout(){
        run(()->{client.logout();return client.machines();},this::reloadMachines,failure->{
            reloadMachines(client.machines());error(failure);
        });
    }

    private void pairDialog() {
        LinearLayout form = form();
        EditText link = field(form, "Link de pareamento", "", false);
        if (wear) link.setVisibility(View.GONE);
        EditText remote = field(form, "Endereço HTTPS da VPS", "", false);
        EditText hostId = field(form, "ID do PC, ex. casa", "", false);
        EditText code = field(form, "Código de 12 caracteres", "", false);
        new AlertDialog.Builder(this).setTitle("Adicionar PC").setView(wrap(form))
            .setNegativeButton("Cancelar", null).setPositiveButton("Parear", (d, w) -> {
                String pasted = text(link).trim();
                pair(pasted.isEmpty() ? Client.link(text(remote).trim(), text(hostId).trim(), text(code).trim()) : Uri.parse(pasted));
            }).show();
    }

    private void pair(Uri link) {
        notifyUser("Pareando…");
        run(() -> client.pair(link, wear ? "Wear OS" : "Android"), machine -> {
            machines.removeIf(host -> host.id.equals(machine.id));
            if (!machine.pin.isEmpty()) machine.discovered = discovered.get(machine.id);
            machines.add(machine);
            notifyUser("PC pareado");
            render(); refresh();
        }, this::error);
    }

    private void manage() {
        choose("Gerenciar PCs", machines, host -> host.name, machine -> {
            if(machine.account){
                confirm("Sair da conta?",machine.remote,this::logout);return;
            }
            if (machine.viaPhone) {
                confirm("Remover " + machine.name + " deste aparelho?", "O cadastro no celular será preservado.", () -> {
                    client.forget(machine); machines.remove(machine); inventories.remove(machine.id); errors.remove(machine.id); render();
                });
                return;
            }
            confirm("Revogar pareamento de " + machine.name + "?",
            "Este dispositivo perderá o acesso.", () -> run(() -> client.post(machine, "/v1/revoke", Client.json()), result -> {
                client.forget(machine); machines.remove(machine); inventories.remove(machine.id); errors.remove(machine.id); render();
            }, this::error));
        });
    }

    private void searchDialog() {
        LinearLayout form = form();
        EditText query = field(form, "Projeto, agente ou estado", search, false);
        new AlertDialog.Builder(this).setTitle("Buscar sessões").setView(form).setNegativeButton("Cancelar", null)
            .setPositiveButton("Buscar", (d, w) -> { search = text(query); render(); }).show();
    }

    private void chooseProject(Client.Machine machine, JSONObject project) {
        String key = projectKey(machine, project);
        String[] options = {"Ver sessões", "Novo Claude Code", "Novo Antigravity", "Novo Codex", "GitHub",
            favorites.contains(key) ? "Remover favorito" : "Adicionar aos favoritos", "Sessões por vez"};
        new AlertDialog.Builder(this).setTitle(project.optString("name")).setItems(options, (d, which) -> {
            if (which == 0) showProject(machine, project);
            else if (which <= 3) start(machine, project, List.of("claude","antigravity","codex").get(which-1), "");
            else if (which == 4) githubMenu(machine, project);
            else if (which == 6) choose("Sessões por vez", List.of(3, 5, 10), String::valueOf, n -> {
                getPreferences(MODE_PRIVATE).edit().putInt("limit/" + key, n).apply();
                for (String tab : ideTabs) shown.remove(key + "/" + tab);
                render();
            });
            else {
                if (!favorites.add(key)) favorites.remove(key);
                getPreferences(MODE_PRIVATE).edit().putStringSet("favorites", new HashSet<>(favorites)).apply();
                render();
            }
        }).show();
    }

    private void settings(Client.Machine m) {
        JSONObject cfg = inventory(m).optJSONObject("settings");
        if (cfg == null) { notifyUser("Atualize a conexão com o PC."); return; }
        List<String> keys = List.of("geminiKey","openaiKey","claudeKey","githubToken","voiceKind","voiceModel","codexPolicy");
        List<String> names = List.of("Chave Gemini","Chave OpenAI","Chave Claude","Token GitHub","IA de voz","Modelo de voz","Aprovação do Codex");
        choose("Integrações · " + m.name, keys, k -> names.get(keys.indexOf(k)) +
            (cfg.has(k) ? " · " + cfg.optString(k) : cfg.optString("configured").contains(k) ? " · configurada" : ""), k -> {
            Consumer<String> save = v -> post(m,"/v1/settings",Client.json("key",k,"value",v), ignored -> refresh());
            if (k.equals("voiceKind") || k.equals("codexPolicy")) {
                choose(names.get(keys.indexOf(k)), k.equals("voiceKind") ? List.of("gemini","openai") : List.of("review","default"), v -> v, save);
            } else {
                LinearLayout form = form();
                EditText value = field(form,names.get(keys.indexOf(k)),k.equals("voiceModel") ? cfg.optString(k) : "",false);
                if (!k.equals("voiceModel")) value.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
                new AlertDialog.Builder(this).setTitle(names.get(keys.indexOf(k))).setView(wrap(form)).setNegativeButton("Cancelar",null)
                    .setPositiveButton("Salvar no PC",(d,w) -> save.accept(text(value))).show();
            }
        });
    }

    private void githubMenu(Client.Machine m, JSONObject p) {
        choose("GitHub · " + p.optString("name"),List.of("Issues","Nova issue","Quadros"),v -> v,v -> {
            if (v.equals("Issues")) issues(m,p,false,"","");
            else if (v.equals("Quadros")) boards(m,p,false,"");
            else editTitle(m,p,"create",0,"");
        });
    }

    private void editTitle(Client.Machine m, JSONObject p,String action,int target,String draft) {
        compose("Título",p.optString("name"),draft,"Salvar",title -> post(m,"/v1/github",
            Client.json("action",action,"project",p.optString("id"),"title",title,"board",target,"number",target), result -> notifyUser("Salvo no GitHub")));
    }

    private void taskSession(Client.Machine m,JSONObject p,JSONObject item) {
        JSONObject content = item.optJSONObject("content");
        String url = content == null ? item.optString("url") : content.optString("url");
        choose("Iniciar sessão local",List.of("claude","codex","antigravity"),OtgActivity::agentName,
            agent -> start(m,p,agent,item.optString("title") + " " + url));
    }

    private void taskCommand(Client.Machine m,JSONObject p,String action,String target,String draft,String agent) {
        Consumer<List<JSONObject>> launch = rows -> {
            rows.removeIf(i -> !matches(i.optString("title"),target) && (target.isEmpty() || !target.replace("#","").equals(i.optString("number"))));
            choose("Escolher tarefa",rows,i -> i.optString("title"),i -> {
                if (agent.isEmpty()) taskSession(m,p,i);
                else {
                    JSONObject source = i.optJSONObject("content");
                    start(m,p,agent,i.optString("title") + " " + (source == null ? i.optString("url") : source.optString("url")));
                }
            });
        };
        if (action.equals("issue_start")) {
            post(m,"/v1/github",Client.json("action","issues","project",p.optString("id")),r -> launch.accept(Client.list(r.optJSONArray("items"))));
            return;
        }
        post(m,"/v1/github",Client.json("action","boards","project",p.optString("id")),r ->
            choose("Escolher quadro",Client.list(r.optJSONArray("items")),b -> b.optString("title"),b ->
                post(m,"/v1/github",Client.json("action","cards","project",p.optString("id"),"board",b.optInt("number")),cards -> {
                    List<JSONObject> rows = Client.list(cards.optJSONArray("items"));
                    if (action.equals("card_start")) { launch.accept(rows); return; }
                    rows.removeIf(i -> !matches(i.optString("title"),target));
                    choose("Mover card",rows,i -> i.optString("title"),i -> {
                        List<JSONObject> statuses = Client.list(cards.optJSONArray("statuses"));
                        statuses.removeIf(o -> !matches(o.optString("name"),draft));
                        choose("Destino",statuses,o -> o.optString("name"),o -> confirm("Mover card",i.optString("title")+" → "+o.optString("name"),() ->
                            post(m,"/v1/github",Client.json("action","move","project",p.optString("id"),"board",b.optInt("number"),"item",i.optString("id"),"status",o.optString("id")),done -> notifyUser("Card atualizado"))));
                    });
                })));
    }

    private void issues(Client.Machine m, JSONObject p, boolean editing,String draft,String number) {
        post(m,"/v1/github",Client.json("action","issues","project",p.optString("id")), result -> {
            List<JSONObject> rows = Client.list(result.optJSONArray("items"));
            if (number.matches("#?[0-9]+")) rows.removeIf(i -> !number.replace("#","").equals(i.optString("number")));
            choose(result.optString("repo"),rows,i -> "#" + i.optString("number") + " " + i.optString("title"),i -> {
                if (editing) editTitle(m,p,"update",i.optInt("number"),draft);
                else choose("Issue",List.of("Iniciar sessão","Editar título"),v -> v,v -> {
                    if (v.equals("Iniciar sessão")) taskSession(m,p,i); else editTitle(m,p,"update",i.optInt("number"),i.optString("title"));
                });
            });
        });
    }

    private void boards(Client.Machine m,JSONObject p,boolean creating,String draft) {
        post(m,"/v1/github",Client.json("action","boards","project",p.optString("id")),r ->
            choose("Quadros",Client.list(r.optJSONArray("items")),b -> b.optString("title"),b -> {
                int n = b.optInt("number");
                if (creating) { editTitle(m,p,"draft",n,draft); return; }
                choose(b.optString("title"),List.of("Ver cards","Criar card"),v -> v,v -> {
                    if (v.equals("Criar card")) editTitle(m,p,"draft",n,"");
                    else post(m,"/v1/github",Client.json("action","cards","project",p.optString("id"),"board",n),cards ->
                        choose("Cards",Client.list(cards.optJSONArray("items")),i -> i.optString("status","Sem status") + " · " + i.optString("title"),i -> choose(i.optString("title"),List.of("Iniciar sessão","Mover card"),a -> a,a -> {
                            if (a.equals("Iniciar sessão")) taskSession(m,p,i);
                            else choose("Novo status",Client.list(cards.optJSONArray("statuses")),o -> o.optString("name"),o ->
                                post(m,"/v1/github",Client.json("action","move","project",p.optString("id"),"board",n,"item",i.optString("id"),"status",o.optString("id")),done -> notifyUser("Card atualizado")));
                        })));
                });
            }));
    }

    private static String projectKey(Client.Machine machine, JSONObject project) {
        return machine.id + "/" + project.optString("id");
    }

    private void showProject(Client.Machine machine, JSONObject project) {
        page = "Projetos"; search = ""; projectFilter = projectKey(machine, project); expanded.add(projectFilter);
        sessionId = ""; selected = null; detail = null; chatList = null; if (scroll != null) scroll.scrollTo(0, 0); render();
    }

    private void start(Client.Machine machine, JSONObject project, String agent, String draft) {
        compose("Nova sessão", machine.name + " · " + project.optString("name") + " · " + agentName(agent), draft, "Iniciar",
            input -> post(machine, "/v1/start", Client.json("project", project.optString("id"), "agent", agent, "text", input),
                result -> openSession(machine, result.optJSONObject("session").optString("id"), null)));
    }

    private void composeMessage(Client.Machine machine, JSONObject session, String draft) {
        if (chatInput != null && session.optString("id").equals(sessionId)) {
            chatInput.setText(draft); chatInput.setSelection(draft.length()); chatInput.requestFocus();
            return;
        }
        compose("Mensagem", machine.name + " · " + session.optString("title"), draft, "Enviar", input -> {
            if (input.trim().isEmpty()) { notifyUser("Escreva uma mensagem."); return; }
            if(session.optBoolean("external")){
                Runnable send=()->post(machine,"/v1/resume",Client.json("session",session.optString("id"),"text",input,"closedOnPc",true),
                    result->openSession(machine,result.optJSONObject("session").optString("id"),null));
                if("atividade desconhecida".equals(session.optString("status")))confirm("Continuar conversa","Confirme que nenhum turno está em execução na IDE.",send);
                else send.run();
                return;
            }
            post(machine, "/v1/message", Client.json("session", session.optString("id"), "text", input), result -> loadDetail(false, null));
        });
    }

    private void resume(Client.Machine machine, JSONObject session) {
        boolean uncertain = "atividade desconhecida".equals(session.optString("status"));
        confirm("Retomar sessão", machine.name + " · " + session.optString("title") +
            (uncertain ? "\nConfirme que a sessão original foi encerrada no PC." : ""), () ->
            post(machine, "/v1/resume", Client.json("session", session.optString("id"), "closedOnPc", uncertain),
                result -> openSession(machine, result.optJSONObject("session").optString("id"), null)));
    }

    private void interrupt(Client.Machine machine, JSONObject session) {
        confirm("Interromper execução?", machine.name + " · " + session.optString("title"),
            () -> post(machine, "/v1/interrupt", Client.json("session", session.optString("id")), result -> loadDetail(false, null)));
    }

    private void post(Client.Machine machine, String path, JSONObject data, Consumer<JSONObject> success) {
        run(() -> client.post(machine, path, data), result -> {
            if (wear) getWindow().getDecorView().performHapticFeedback(android.view.HapticFeedbackConstants.CONFIRM);
            success.accept(result);
        }, this::error);
    }

    private void showPending(JSONObject pending, String suggestion) {
        Client.Machine machine = selected;
        if (machine == null) return;
        LinearLayout form = form();
        String pendingId = pending.optString("id");
        String kind = pending.optString("kind");
        label(form, machine.name, ACCENT);
        if (!suggestion.isEmpty()) label(form, "Você disse: " + suggestion, MUTED);
        AlertDialog dialog = new AlertDialog.Builder(this).setTitle(pending.optString("title", "Responder"))
            .setView(wrap(form)).setNegativeButton("Voltar", null).create();
        Consumer<JSONObject> answer = data -> {
            dialog.dismiss();
            post(machine, "/v1/decision", data, result -> loadDetail(false, null));
        };
        if (kind.equals("permission")) {
            label(form, pending.optString("detail"), TEXT);
            for (JSONObject option : Client.list(pending.optJSONArray("options"))) {
                button(form, option.optString("label"), () -> answer.accept(Client.json("pending", pendingId, "option", option.optString("id"))), false);
            }
        } else {
            Map<String, Work<Object>> fields = new LinkedHashMap<>();
            if (kind.equals("question")) addQuestions(form, pending, fields);
            else addForm(form, pending.optJSONObject("schema"), fields);
            button(form, "Enviar resposta", () -> {
                JSONObject answers = new JSONObject();
                try {
                    for (Map.Entry<String, Work<Object>> entry : fields.entrySet()) {
                        Object value = entry.getValue().run();
                        if (value != null) answers.put(entry.getKey(), value);
                    }
                    answer.accept(Client.json("pending", pendingId, "answers", answers));
                } catch (Exception invalid) { notifyUser("Confira o formato das respostas e os campos obrigatórios."); }
            }, true);
        }
        button(form, kind.equals("permission") ? "Negar pedido" : "Cancelar pergunta",
            () -> answer.accept(Client.json("pending", pendingId, "cancelled", true)), false);
        dialog.show();
    }

    private void addQuestions(LinearLayout form, JSONObject pending, Map<String, Work<Object>> fields) {
        for (JSONObject question : Client.list(pending.optJSONArray("questions"))) {
            String key = question.optString("question");
            label(form, key, TEXT);
            boolean multi = question.optBoolean("multiSelect");
            List<CheckBox> choices = new ArrayList<>();
            for (JSONObject option : Client.list(question.optJSONArray("options"))) {
                String label = option.optString("label");
                CheckBox check = new CheckBox(this);
                check.setText(label + (option.optString("description").isEmpty() ? "" : "\n" + option.optString("description")));
                check.setTextColor(TEXT);
                check.setTag(label); choices.add(check); form.addView(check);
                if (!multi) check.setOnCheckedChangeListener((b, checked) -> {
                    if (checked) for (CheckBox other : choices) if (other != check) other.setChecked(false);
                });
            }
            EditText custom = field(form, "Ou dite uma resposta", "", true);
            fields.put(key, () -> {
                if (!text(custom).trim().isEmpty()) return text(custom);
                JSONArray values = new JSONArray();
                for (CheckBox check : choices) if (check.isChecked()) values.put(check.getTag());
                if (values.length() == 0) throw new IllegalArgumentException();
                return multi ? values : values.getString(0);
            });
        }
    }

    private void addForm(LinearLayout form, JSONObject schema, Map<String, Work<Object>> fields) {
        JSONObject properties = schema == null ? null : schema.optJSONObject("properties");
        if (properties == null) return;
        for (Iterator<String> keys = properties.keys(); keys.hasNext();) {
            String key = keys.next();
            JSONObject value = properties.optJSONObject(key);
            if (value == null) continue;
            String type = value.optString("type");
            String hint = value.optString("title", key);
            JSONArray options = value.optJSONArray("enum");
            if (options != null) hint += " (" + options.toString() + ")";
            EditText input = field(form, hint, "", false);
            fields.put(key, () -> {
                String entered = text(input).trim();
                if (entered.isEmpty()) return null;
                switch (type) {
                    case "integer": return Long.valueOf(entered);
                    case "number": return Double.valueOf(entered);
                    case "boolean":
                        if (Set.of("true", "sim").contains(normalize(entered))) return true;
                        if (Set.of("false", "nao").contains(normalize(entered))) return false;
                        throw new IllegalArgumentException();
                    default: return entered;
                }
            });
        }
    }

    private void speak(Consumer<String> callback) {
        Intent voice = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "pt-BR");
        try { speechResult = callback; startActivityForResult(voice, VOICE_REQUEST); }
        catch (RuntimeException unavailable) { speechResult = null; compose("Comando de texto", "", "", "Interpretar", callback); }
    }

    @Override protected void onActivityResult(int requestCode, int result, Intent data) {
        super.onActivityResult(requestCode, result, data);
        if (requestCode == 83) {
            authenticating = false;
            if (result != RESULT_OK) { finish(); return; }
            unlocked = true;
            render();
            handleLink(getIntent());
            getIntent().setData(null);
            return;
        }
        if (requestCode != VOICE_REQUEST) return;
        Consumer<String> callback = speechResult;
        speechResult = null;
        if (callback == null || result != RESULT_OK || data == null) return;
        List<String> choices = data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
        if (choices != null && !choices.isEmpty()) callback.accept(choices.get(0));
    }

    private void interpret(String transcript) {
        if (transcript.trim().isEmpty()) return;
        if (machines.isEmpty()) { notifyUser("Adicione um PC para interpretar comandos."); return; }
        Consumer<Client.Machine> submit = machine -> run(
            () -> client.post(machine, "/v1/command", Client.json("text", transcript)),
            this::handleCommand, this::error);
        if (selected != null) submit.accept(selected);
        else if (machines.size() == 1) submit.accept(machines.get(0));
        else {
            List<Client.Machine> available = new ArrayList<>();
            for (Client.Machine machine : machines) if (!errors.containsKey(machine.id)) available.add(machine);
            if (available.isEmpty()) { notifyUser("Nenhum PC conectado para interpretar o comando."); return; }
            submit.accept(available.get(0));
        }
    }

    private static final class Target {
        final Client.Machine machine;
        final JSONObject item;
        Target(Client.Machine machine, JSONObject item) { this.machine = machine; this.item = item; }
    }

    private void handleCommand(JSONObject command) {
        String action = command.optString("action");
        String machineName = nullable(command, "machine");
        String agentName = nullable(command, "agent");
        String projectName = nullable(command, "project");
        String sessionName = nullable(command, "session");
        String draft = nullable(command, "text");
        if (action.equals("unknown")) { notifyUser("Comando não identificado. Você também pode usar os botões."); return; }
        if (action.equals("list_pending")) {
            page = "Pendências"; back();
            return;
        }
        List<Client.Machine> candidates = new ArrayList<>();
        for (Client.Machine machine : machines) if (matches(machine.id, machineName) || matches(machine.name, machineName)) candidates.add(machine);
        if (candidates.isEmpty()) { notifyUser("PC não encontrado."); return; }
        if (action.equals("open_project") || action.equals("start") || action.startsWith("issue_") || action.startsWith("card_")) {
            List<Target> projects = new ArrayList<>();
            for (Client.Machine machine : candidates) for (JSONObject project : Client.list(inventory(machine).optJSONArray("projects"))) {
                if (matches(project.optString("name"), projectName) || matches(project.optString("id"), projectName)) projects.add(new Target(machine, project));
            }
            choose("Escolher projeto", projects, p -> p.machine.name + " · " + p.item.optString("name"), chosen -> {
                if (action.equals("open_project")) showProject(chosen.machine, chosen.item);
                else if (List.of("issue_start","card_start","card_move").contains(action)) taskCommand(chosen.machine,chosen.item,action,sessionName,draft,agentName);
                else if (action.equals("issue_create")) editTitle(chosen.machine, chosen.item, "create", 0, draft);
                else if (action.equals("issue_update")) issues(chosen.machine, chosen.item, true, draft, sessionName);
                else if (action.equals("card_create")) boards(chosen.machine, chosen.item, true, draft);
                else if (!agentName.isEmpty()) start(chosen.machine, chosen.item, agentName, draft);
                else choose("Agente", List.of("claude", "codex", "antigravity"), OtgActivity::agentName,
                    value -> start(chosen.machine, chosen.item, value, draft));
            });
            return;
        }
        List<Target> sessions = new ArrayList<>();
        for (Client.Machine machine : candidates) {
            JSONObject snapshot = inventory(machine);
            List<JSONObject> pending = Client.list(snapshot.optJSONArray("pending"));
            List<JSONObject> localSessions = Client.list(snapshot.optJSONArray("sessions"));
            if (machine == selected && detail != null) {
                JSONObject current = detail.optJSONObject("session");
                if (current != null) {
                    localSessions.removeIf(item -> item.optString("id").equals(current.optString("id")));
                    localSessions.add(current);
                    pending.addAll(Client.list(detail.optJSONArray("pending")));
                }
            }
            for (JSONObject session : localSessions) {
                String projectId = session.optString("project");
                boolean pendingHere = false;
                for (JSONObject p : pending) if (p.optString("session").equals(session.optString("id"))) pendingHere = true;
                if (action.equals("decision") && !pendingHere) continue;
                if (session.optBoolean("external") && (action.equals("interrupt") || action.equals("message") && (session.optBoolean("hook") || "ativa fora do OTG".equals(session.optString("status"))))) continue;
                if (action.equals("resume") && !session.optBoolean("external")) continue;
                if ((matches(projectId, projectName) || matches(projectName(machine, projectId), projectName))
                    && matches(session.optString("title"), sessionName) && matches(session.optString("agent"), agentName)) {
                    sessions.add(new Target(machine, session));
                }
            }
        }
        if (selected != null && machineName.isEmpty() && projectName.isEmpty() && sessionName.isEmpty()) {
            for (Target candidate : new ArrayList<>(sessions)) if (candidate.machine == selected && candidate.item.optString("id").equals(sessionId)) {
                sessions = List.of(candidate); break;
            }
        }
        choose("Escolher sessão", sessions, entry -> entry.machine.name + " · " + caption(entry.machine, entry.item), target -> {
            Client.Machine machine = target.machine; JSONObject session = target.item;
            switch (action) {
                case "open_session": openSession(machine, session.optString("id"), null); break;
                case "message": openSession(machine, session.optString("id"), ignored -> composeMessage(machine, session, draft)); break;
                case "resume": resume(machine, session); break;
                case "interrupt": interrupt(machine, session); break;
                case "decision": openSession(machine, session.optString("id"), data ->
                    choose("Escolher pendência", Client.list(data.optJSONArray("pending")),
                        pending -> pending.optString("title", "Pergunta"), pending -> showPending(pending, draft))); break;
                default: notifyUser("Comando não identificado.");
            }
        });
    }

    private <T> void choose(String title, List<T> values, java.util.function.Function<T, String> name, Consumer<T> action) {
        if (values.isEmpty()) { notifyUser("Nenhum resultado disponível."); return; }
        if (values.size() == 1) { action.accept(values.get(0)); return; }
        String[] labels = new String[values.size()];
        for (int i = 0; i < values.size(); i++) labels[i] = name.apply(values.get(i));
        new AlertDialog.Builder(this).setTitle(title).setItems(labels, (d, which) -> action.accept(values.get(which))).show();
    }

    private void confirm(String title, String message, Runnable action) {
        new AlertDialog.Builder(this).setTitle(title).setMessage(message).setNegativeButton("Cancelar", null)
            .setPositiveButton("Confirmar", (d, w) -> action.run()).show();
    }

    private void compose(String title, String destination, String draft, String action, Consumer<String> send) {
        LinearLayout form = form();
        if (!destination.isEmpty()) label(form, destination, MUTED);
        EditText input = field(form, "Digite ou dite", draft, true);
        new AlertDialog.Builder(this).setTitle(title).setView(wrap(form)).setNegativeButton("Cancelar", null)
            .setPositiveButton(action, (d, w) -> send.accept(text(input))).show();
    }

    private EditText field(LinearLayout parent, String hint, String value, boolean multi) {
        EditText field = new EditText(this);
        field.setHint(hint); field.setText(value);
        field.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES | (multi ? InputType.TYPE_TEXT_FLAG_MULTI_LINE : 0));
        parent.addView(field, new LinearLayout.LayoutParams(-1, -2));
        if (wear && multi) button(parent, "Ditar", () -> speak(field::setText), false);
        return field;
    }

    private LinearLayout form() {
        LinearLayout form = new LinearLayout(this);
        form.setOrientation(LinearLayout.VERTICAL); form.setPadding(dp(18), dp(8), dp(18), dp(8));
        return form;
    }

    private ScrollView wrap(View view) {
        ScrollView container = new ScrollView(this); container.addView(view);
        return container;
    }

    private LinearLayout group(LinearLayout parent, int orientation) {
        LinearLayout row = new LinearLayout(this); row.setOrientation(orientation);
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, -2); params.setMargins(0, dp(4), 0, dp(4));
        parent.addView(row, params);
        return row;
    }

    private TextView text(String value, int color, float size) {
        TextView label = new TextView(this);
        label.setText(value); label.setTextColor(color); label.setTextSize(size);
        return label;
    }

    private void heading(String value) {
        TextView label = label(content, value, TEXT);
        label.setTextSize(wear ? 20 : 24); label.setTypeface(null, Typeface.BOLD);
    }

    private void sectionTitle(LinearLayout parent, String value) {
        TextView label = label(parent, value, MUTED);
        label.setTextSize(13); label.setTypeface(null, Typeface.BOLD); label.setAllCaps(true);
        label.setPadding(0, dp(14), 0, dp(4));
    }

    private TextView label(LinearLayout parent, String value, int color) {
        TextView label = text(value, color, wear ? 14 : 15);
        label.setPadding(0, dp(6), 0, dp(6));
        parent.addView(label);
        return label;
    }

    private void button(LinearLayout parent, String value, Runnable click, boolean accent) {
        Button button = new Button(this);
        button.setText(value); button.setAllCaps(false); button.setTextSize(wear ? 14 : 15);
        button.setMinHeight(dp(48)); button.setMinimumHeight(dp(48)); button.setSingleLine(false);
        button.setStateListAnimator(null);
        button.setPadding(dp(14), dp(8), dp(14), dp(8));
        button.setGravity(Gravity.CENTER); button.setTextColor(accent ? ACCENT_INK : TEXT);
        if (accent) button.setTypeface(null, Typeface.BOLD);
        button.setBackground(ripple(accent ? ACCENT : SURFACE_2, accent ? 0 : BORDER, 14));
        button.setOnClickListener(view -> click.run());
        boolean horizontal = parent.getOrientation() == LinearLayout.HORIZONTAL;
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(horizontal ? 0 : -1, -2, horizontal ? 1 : 0);
        params.setMargins(horizontal ? dp(3) : 0, dp(4), horizontal ? dp(3) : 0, dp(4));
        parent.addView(button, params);
    }

    private ImageButton iconButton(String icon, String description, Runnable click, int tint, int background, int size) {
        ImageButton button = new ImageButton(this);
        button.setImageResource(drawable(icon));
        button.setImageTintList(ColorStateList.valueOf(tint));
        button.setScaleType(ImageView.ScaleType.CENTER);
        button.setContentDescription(description);
        button.setTooltipText(description);
        button.setBackground(ripple(background, 0, size / 2));
        button.setOnClickListener(view -> click.run());
        button.setLayoutParams(new LinearLayout.LayoutParams(dp(size), dp(size)));
        return button;
    }

    private LinearLayout segmented(LinearLayout parent) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setPadding(dp(4), dp(4), dp(4), dp(4));
        row.setBackground(rounded(SURFACE, BORDER, 16));
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, -2);
        params.setMargins(0, dp(6), 0, dp(4));
        parent.addView(row, params);
        return row;
    }

    private void segment(LinearLayout row, String value, boolean active, Runnable click) {
        TextView item = text(value, active ? ACCENT_INK : TEXT, wear ? 13 : 14);
        item.setGravity(Gravity.CENTER);
        item.setMinHeight(dp(40));
        item.setTypeface(null, active ? Typeface.BOLD : Typeface.NORMAL);
        item.setBackground(ripple(active ? ACCENT : Color.TRANSPARENT, 0, 12));
        item.setOnClickListener(view -> click.run());
        row.addView(item, new LinearLayout.LayoutParams(0, -2, 1));
    }

    private LinearLayout card(LinearLayout parent) {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(rounded(SURFACE, BORDER, 16));
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, -2);
        params.setMargins(0, dp(5), 0, dp(5));
        parent.addView(card, params);
        return card;
    }

    private View dot(int color) {
        View dot = new View(this);
        dot.setBackground(rounded(color, 0, 99));
        dot.setLayoutParams(new LinearLayout.LayoutParams(dp(8), dp(8)));
        return dot;
    }

    private int drawable(String name) {
        return getResources().getIdentifier(name, "drawable", getPackageName());
    }

    private GradientDrawable rounded(int color, int stroke, int radius) {
        GradientDrawable background = new GradientDrawable();
        background.setColor(color); background.setCornerRadius(dp(radius));
        if (stroke != 0) background.setStroke(Math.max(1, dp(1)), stroke);
        return background;
    }

    private RippleDrawable ripple(int color, int stroke, int radius) {
        GradientDrawable mask = rounded(Color.WHITE, 0, radius);
        return new RippleDrawable(ColorStateList.valueOf(Color.argb(48, 255, 255, 255)), rounded(color, stroke, radius), mask);
    }

    private GradientDrawable shape(int color) { return rounded(color, 0, 14); }

    private String projectName(Client.Machine machine, String id) {
        JSONObject project = find(Client.list(inventory(machine).optJSONArray("projects")), id);
        return project == null ? id : project.optString("name");
    }

    private String caption(Client.Machine machine, JSONObject session) {
        return session.optString("title") + "\n" + projectName(machine, session.optString("project")) + " · "
            + agentName(session.optString("agent")) + " · " + session.optString("status");
    }

    private static JSONObject find(List<JSONObject> values, String id) {
        for (JSONObject value : values) if (id.equals(value.optString("id"))) return value;
        return null;
    }

    private static String nullable(JSONObject data, String field) { return data.isNull(field) ? "" : data.optString(field); }
    private static String text(EditText field) { return field.getText().toString(); }
    private static String agentName(String id) { return id.equals("claude") ? "Claude Code" : id.equals("codex") ? "Codex" : "Antigravity"; }
    private static boolean matches(String value, String filter) { return filter.isEmpty() || normalize(value).contains(normalize(filter)); }
    private static String normalize(String value) {
        return java.text.Normalizer.normalize(value.toLowerCase(Locale.ROOT).trim(), java.text.Normalizer.Form.NFD).replaceAll("\\p{M}", "");
    }
    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }
}
