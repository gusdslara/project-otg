package otg;

import static otg.Ui.*;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.InsetDrawable;
import android.net.Uri;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.RecognizerIntent;
import android.text.Editable;
import android.text.InputType;
import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.TextUtils;
import android.text.TextWatcher;
import android.text.style.BackgroundColorSpan;
import android.text.style.ForegroundColorSpan;
import android.text.style.StyleSpan;
import android.text.style.TypefaceSpan;
import android.view.Gravity;
import android.view.HapticFeedbackConstants;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Calendar;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.function.Supplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * One activity for phone, tablet and Wear OS. The window is a fixed shell (list pane + chat pane); polls never
 * rebuild it. Each pane is a keyed list of items that is reconciled in place, so scroll position, focus and
 * half-typed answers survive every automatic refresh.
 */
public final class OtgActivity extends Activity {
    private static final Pattern FENCE = Pattern.compile("```[^\\n]*\\n?");
    private static final Pattern INLINE = Pattern.compile("`[^`\\n]+`|\\*\\*[^*\\n]+\\*\\*");
    private static final int VOICE_REQUEST = 34;
    private static final long FRESH = 120_000;

    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newFixedThreadPool(5);
    private final Map<String, JSONObject> inventories = new LinkedHashMap<>();
    private final Map<String, String> errors = new HashMap<>();
    private final Map<String, String> discovered = new HashMap<>();
    private final Map<String, Long> clock = new HashMap<>();     // server clock minus device clock, per PC
    private final Map<String, Long> syncedAt = new HashMap<>();  // device time of the last good inventory, per PC
    private final Set<String> fetching = new HashSet<>();
    private final Set<String> answered = new HashSet<>();        // pending ids answered here, hidden until the host drops them
    private final List<Client.Machine> machines = new ArrayList<>();
    private volatile Client.Machine boardMachine;
    private final Set<String> favorites = new HashSet<>();
    private final List<String> ideTabs = List.of("claude", "codex", "antigravity");
    private final Map<String, Boolean> toggled = new HashMap<>();
    private final Map<String, Integer> shown = new HashMap<>();
    private final Map<String, String> unsent = new HashMap<>();
    private Client client;
    private Ui u;
    private boolean unlocked, authenticating, wear, visible, detailLoading, wide;
    private String ide = "claude", search = "";
    private float touchX, touchY;
    private Client.Machine navMachine, selected;
    private JSONObject detail;
    private String sessionId = "";
    private int historyBefore, epoch, bubbleMax, cardWidth;
    private Consumer<String> speechResult;
    private NsdManager.DiscoveryListener discovery;

    // Shell: built once after unlock.
    private LinearLayout shell, listPane, listBox, chatBody, chatList, chatHeader, composer, activityRow;
    private FrameLayout chatPane;
    private View paneDivider, chatEmpty;
    private ScrollView listScroll, chatScroll;
    private TextView listTitle, listSync, chatTitle, chatMeta, chatNote, activityText, draftText;
    private ImageView chatMetaIcon;
    private ImageButton listBack, listSearch, chatBack, chatSend, chatStop, jump;
    private EditText chatInput;
    private String feedVersion = "", layoutKey = "", optimistic;
    private boolean sending, stickEnd = true, unseen, jumpAccent;
    private long inventoryAt;

    private final Runnable refreshLoop = new Runnable() {
        public void run() {
            if (!visible) return;
            boolean chat = !sessionId.isEmpty();
            if (!chat || wide || System.currentTimeMillis() - inventoryAt > 10_000) { inventoryAt = System.currentTimeMillis(); refresh(); }
            if (chat) loadDetail(false, null);
            render();
            ui.postDelayed(this, hot() ? 2_000 : wear ? 8_000 : 5_000);
        }
    };
    private final Runnable ticker = new Runnable() {
        public void run() {
            if (!visible) return;
            updateSync(); updateActivity();
            ui.postDelayed(this, 1_000);
        }
    };

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        wear = getPackageManager().hasSystemFeature(PackageManager.FEATURE_WATCH);
        u = new Ui(this, wear);
        client = new Client(this);
        machines.addAll(client.machines());
        favorites.addAll(getPreferences(MODE_PRIVATE).getStringSet("favorites", Set.of()));
        getWindow().setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(BG));
        getWindow().setStatusBarColor(BG);
        getWindow().setNavigationBarColor(BG);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        // targetSdk 35 is edge-to-edge: draw behind the bars and pad with real insets (bars + keyboard).
        getWindow().setDecorFitsSystemWindows(false);
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
    }

    @Override protected void onResume() {
        super.onResume();
        if (!unlocked) {
            if (authenticating) return;
            android.app.KeyguardManager lock = (android.app.KeyguardManager) getSystemService(KEYGUARD_SERVICE);
            Intent challenge = lock.createConfirmDeviceCredentialIntent("Project OTG", "Desbloqueie para controlar seus PCs");
            if (challenge == null) {
                show(new AlertDialog.Builder(this).setMessage("Configure um PIN ou senha de bloqueio neste dispositivo para abrir o OTG.")
                    .setPositiveButton("Fechar", (d, w) -> finish()).setOnCancelListener(d -> finish()));
            } else {
                authenticating = true;
                startActivityForResult(challenge, 83);
            }
            return;
        }
        visible = true;
        discoverLan();
        ui.removeCallbacks(refreshLoop); ui.removeCallbacks(ticker);
        ui.post(refreshLoop); ui.post(ticker);
    }

    @Override protected void onPause() {
        visible = false;
        ui.removeCallbacks(refreshLoop); ui.removeCallbacks(ticker);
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

    @Override public void onConfigurationChanged(Configuration config) {
        super.onConfigurationChanged(config);
        // Rotation and folding only re-flow the shell; bubbles are rebuilt for the new width.
        epoch++; feedVersion = "";
        render();
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (unlocked) handleLink(intent);
    }

    private void handleLink(Intent intent) {
        Uri link = intent.getData();
        if (link != null && "otg-session".equals(link.getScheme()) && link.getPathSegments().size() == 2) {
            for (Client.Machine machine : machines) if (machine.id.equals(link.getPathSegments().get(0))) {
                navMachine = machine;
                openSession(machine, link.getPathSegments().get(1), null); break;
            }
            intent.setData(null); return;
        }
        if (link != null && "otg".equals(link.getScheme())) {
            show(new AlertDialog.Builder(this).setTitle("Adicionar PC")
                .setMessage("Parear " + link.getQueryParameter("id") + " com este dispositivo?")
                .setNegativeButton("Cancelar", null).setPositiveButton("Parear", (d, w) -> pair(link)));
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

    // ---------- Plumbing ----------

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

    private static String reason(Exception error, String fallback) {
        return error instanceof Client.Failure && error.getMessage() != null ? error.getMessage() : fallback;
    }

    private void error(Exception error) { notifyUser(reason(error, "Não foi possível conectar ao PC.")); }

    private void notifyUser(String text) { Toast.makeText(this, text, Toast.LENGTH_LONG).show(); }

    private void haptic() {
        if (wear) getWindow().getDecorView().performHapticFeedback(HapticFeedbackConstants.CONFIRM);
    }

    private void post(Client.Machine machine, String path, JSONObject data, Consumer<JSONObject> success) {
        run(() -> client.post(machine, path, data), result -> { haptic(); success.accept(result); }, this::error);
    }

    private void remember(Client.Machine machine, JSONObject reply) {
        if (reply.has("now")) clock.put(machine.id, reply.optLong("now") - System.currentTimeMillis());
    }

    /** Current time on the PC's clock, so "há 2 min" stays right when the device clock is off. */
    private long now(Client.Machine machine) {
        Long skew = machine == null ? null : clock.get(machine.id);
        return System.currentTimeMillis() + (skew == null ? 0 : skew);
    }

    private void refresh() {
        for (Client.Machine machine : machines) {
            if (!fetching.add(machine.id)) continue;
            run(() -> client.get(machine, "/v1/inventory"), snapshot -> {
                fetching.remove(machine.id);
                if (!machines.contains(machine)) return;
                inventories.put(machine.id, snapshot);
                remember(machine, snapshot);
                syncedAt.put(machine.id, System.currentTimeMillis());
                SessionAlerts.observe(this, machine, snapshot);
                errors.remove(machine.id);
                render();
            }, failure -> {
                fetching.remove(machine.id);
                if (!machines.contains(machine)) return;
                errors.put(machine.id, reason(failure, "Sem conexão"));
                render();
            });
        }
    }

    private void refreshNow() {
        refresh();
        if (!sessionId.isEmpty()) loadDetail(false, null);
    }

    private JSONObject inventory(Client.Machine machine) {
        JSONObject snapshot = inventories.get(machine.id);
        return snapshot == null ? new JSONObject() : snapshot;
    }

    private static boolean busy(JSONObject session) {
        String status = session.optString("status");
        return status.equals("em execução") || session.optJSONObject("activity") != null
            || status.equals("ativa fora do OTG") && "busy".equals(session.optString("live"));
    }

    /** Fast polling while something is running or waiting on the PC in view. */
    private boolean hot() {
        if (sending) return true;
        if (!sessionId.isEmpty() && detail != null) {
            JSONArray pending = detail.optJSONArray("pending");
            if (detail.optBoolean("running") || detail.optJSONObject("activity") != null || pending != null && pending.length() > 0) return true;
        }
        for (Client.Machine machine : navMachine != null ? List.of(navMachine) : machines) {
            JSONObject data = inventories.get(machine.id);
            if (data == null) continue;
            JSONArray pending = data.optJSONArray("pending");
            if (pending != null && pending.length() > 0) return true;
            for (JSONObject session : Client.list(data.optJSONArray("sessions"))) if (busy(session)) return true;
        }
        return false;
    }

    // ---------- Shell ----------

    private int dp(float value) { return u.dp(value); }

    private int roundInset() {
        return getResources().getConfiguration().isScreenRound()
            ? Math.round(getResources().getDisplayMetrics().widthPixels * 0.09f) : dp(S3);
    }

    private void buildShell() {
        shell = new LinearLayout(this) {
            // Wear's swipe-to-dismiss closes the whole app unless content claims the gesture: inside a PC or a
            // conversation the swipe means "back one level" instead (handled in dispatchTouchEvent).
            @Override public boolean canScrollHorizontally(int direction) {
                return wear && direction < 0 && (!sessionId.isEmpty() || navMachine != null) || super.canScrollHorizontally(direction);
            }
        };
        shell.setOrientation(LinearLayout.HORIZONTAL);
        shell.setBackgroundColor(BG);

        listPane = u.column();
        if (!wear) {
            LinearLayout head = u.row();
            head.setPadding(dp(S2), dp(S2), dp(S2), dp(S2));
            listBack = u.iconButton("otg_back", "Voltar aos PCs", this::goHome, TEXT, Color.TRANSPARENT, TOUCH);
            head.addView(listBack);
            LinearLayout titles = u.column();
            titles.setPadding(dp(S2), 0, dp(S2), 0);
            listTitle = u.line("Project OTG", TEXT, 20);
            listTitle.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
            listSync = u.line("", MUTED, 12);
            titles.addView(listTitle); titles.addView(listSync);
            head.addView(titles, Ui.weight());
            listSearch = u.iconButton("otg_search", "Buscar sessões", this::searchDialog, TEXT, Color.TRANSPARENT, TOUCH);
            head.addView(listSearch);
            head.addView(u.iconButton("otg_more", "Mais opções", this::moreMenu, TEXT, Color.TRANSPARENT, TOUCH));
            listPane.addView(head);
        }
        listScroll = u.scroller();
        listBox = u.column();
        int side = wear ? roundInset() : dp(S4);
        listBox.setPadding(side, dp(wear ? 26 : S1), side, dp(wear ? 40 : S6));
        listScroll.addView(listBox, new FrameLayout.LayoutParams(-1, -2));
        listPane.addView(listScroll, new LinearLayout.LayoutParams(-1, 0, 1));
        shell.addView(listPane, new LinearLayout.LayoutParams(-1, -1));

        paneDivider = new View(this);
        paneDivider.setBackgroundColor(BORDER);
        shell.addView(paneDivider, new LinearLayout.LayoutParams(Math.max(1, dp(1)), -1));

        chatPane = new FrameLayout(this);
        buildChat();
        shell.addView(chatPane, new LinearLayout.LayoutParams(0, -1, 1));

        shell.setOnApplyWindowInsetsListener((view, insets) -> {
            android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            android.graphics.Insets ime = insets.getInsets(WindowInsets.Type.ime());
            view.setPadding(bars.left, bars.top, bars.right, Math.max(bars.bottom, ime.bottom));
            return WindowInsets.CONSUMED;
        });
        setContentView(shell);
        shell.requestApplyInsets();
    }

    private void buildChat() {
        chatBody = u.column();
        chatHeader = u.row();
        if (!wear) {
            chatBack = u.iconButton("otg_back", "Voltar", this::back, TEXT, Color.TRANSPARENT, TOUCH);
            chatHeader.addView(chatBack);
        }
        LinearLayout titles = u.column();
        titles.setPadding(dp(wear ? 0 : S2), 0, dp(wear ? 0 : S2), 0);
        chatTitle = u.line("Sessão", TEXT, wear ? 13 : 16);
        chatTitle.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
        LinearLayout meta = u.row();
        chatMetaIcon = u.icon("otg_message", MUTED, wear ? 12 : 14);
        chatMeta = u.line("Carregando…", MUTED, 12);
        chatMeta.setPadding(dp(6), 0, 0, 0);
        meta.addView(chatMetaIcon);
        if (wear) {
            titles.setGravity(Gravity.CENTER_HORIZONTAL); chatTitle.setGravity(Gravity.CENTER); meta.setGravity(Gravity.CENTER);
            meta.addView(chatMeta, new LinearLayout.LayoutParams(-2, -2));
        } else meta.addView(chatMeta, Ui.weight());
        titles.addView(chatTitle); titles.addView(meta);
        chatHeader.addView(titles, Ui.weight());
        chatStop = u.iconButton("otg_stop", "Interromper", () -> {
            JSONObject session = detail == null ? null : detail.optJSONObject("session");
            if (session != null && selected != null) interrupt(selected, session);
        }, DANGER, Color.TRANSPARENT, wear ? 40 : TOUCH);
        chatStop.setVisibility(View.GONE);
        chatHeader.addView(chatStop);
        chatBody.addView(chatHeader);
        if (!wear) {
            View divider = new View(this); divider.setBackgroundColor(BORDER);
            chatBody.addView(divider, new LinearLayout.LayoutParams(-1, Math.max(1, dp(1))));
        }

        FrameLayout feed = new FrameLayout(this);
        chatScroll = u.scroller();
        chatList = u.column();
        chatScroll.addView(chatList, new FrameLayout.LayoutParams(-1, -2));
        feed.addView(chatScroll, new FrameLayout.LayoutParams(-1, -1));
        jump = u.iconButton("otg_arrow_down", "Ir para as mensagens mais recentes", this::jumpToEnd, TEXT, SURFACE_2, wear ? 36 : 44);
        jump.setBackground(u.ripple(SURFACE_2, BORDER, 22));
        jump.setElevation(dp(S1));
        jump.setVisibility(View.GONE);
        FrameLayout.LayoutParams corner = new FrameLayout.LayoutParams(dp(wear ? 36 : 44), dp(wear ? 36 : 44), Gravity.BOTTOM | (wear ? Gravity.CENTER_HORIZONTAL : Gravity.END));
        corner.setMargins(dp(S3), dp(S3), dp(S3), dp(wear ? S1 : S3));
        feed.addView(jump, corner);
        chatBody.addView(feed, new LinearLayout.LayoutParams(-1, 0, 1));
        // Follow the conversation only while the reader is already at the end.
        chatScroll.setOnScrollChangeListener((v, x, y, oldX, oldY) -> {
            stickEnd = nearEnd();
            if (stickEnd) unseen = false;
            updateJump();
        });
        View.OnLayoutChangeListener pin = (v, l, t, r, b, ol, ot, or, ob) -> {
            if (stickEnd) scrollToEnd();
            jump.post(this::updateJump);
        };
        chatList.addOnLayoutChangeListener(pin);
        chatScroll.addOnLayoutChangeListener(pin);

        activityRow = u.row();
        activityRow.addView(u.spinner(BUSY, 14));
        activityText = u.line("", BUSY, wear ? 12 : 13);
        activityText.setPadding(dp(S2), 0, 0, 0);
        activityRow.addView(activityText, Ui.weight());
        activityRow.setVisibility(View.GONE);
        chatBody.addView(activityRow);

        composer = u.column();
        chatNote = u.text("", MUTED, 12);
        chatNote.setPadding(dp(6), 0, dp(6), dp(S1));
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
        chatInput.setMinHeight(dp(wear ? 40 : TOUCH));
        chatInput.setPadding(dp(wear ? S3 : S4), dp(wear ? 8 : 10), dp(wear ? S3 : S4), dp(wear ? 8 : 10));
        chatInput.setBackground(u.rounded(SURFACE, BORDER, 24));
        chatInput.addTextChangedListener(new TextWatcher() {
            public void beforeTextChanged(CharSequence s, int a, int b, int c) {}
            public void onTextChanged(CharSequence s, int a, int b, int c) {}
            public void afterTextChanged(Editable value) {
                if (!sessionId.isEmpty()) unsent.put(sessionId, value.toString());
                sendState();
            }
        });
        LinearLayout.LayoutParams inputParams = new LinearLayout.LayoutParams(0, -2, 1);
        inputParams.setMargins(0, 0, dp(S2), 0);
        row.addView(chatInput, inputParams);
        chatSend = u.iconButton("otg_send", "Enviar", this::sendChat, ACCENT_INK, ACCENT, wear ? 40 : TOUCH);
        row.addView(chatSend);
        composer.addView(row);
        chatBody.addView(composer);

        LinearLayout empty = u.column();
        empty.setGravity(Gravity.CENTER);
        empty.setPadding(dp(S6), dp(S6), dp(S6), dp(S6));
        empty.addView(u.icon("otg_message", BORDER, 40));
        TextView hint = u.text("Escolha uma sessão para ver a conversa.", MUTED, 15);
        hint.setGravity(Gravity.CENTER); hint.setPadding(0, dp(S3), 0, 0);
        empty.addView(hint);
        chatEmpty = empty;
        chatPane.addView(chatBody, new FrameLayout.LayoutParams(-1, -1));
        chatPane.addView(chatEmpty, new FrameLayout.LayoutParams(-1, -1));
    }

    /** Single pane on phones and watches; list + conversation side by side from 720dp. */
    private void applyLayout() {
        Configuration config = getResources().getConfiguration();
        wide = !wear && config.screenWidthDp >= 720;
        boolean chat = !sessionId.isEmpty();
        String key = wide + "/" + chat + "/" + config.screenWidthDp + "/" + epoch;
        if (key.equals(layoutKey)) return;
        layoutKey = key;
        int screen = dp(config.screenWidthDp);
        int listWidth = wide ? dp(Math.max(320, Math.min(420, config.screenWidthDp * 0.36f))) : screen;
        listPane.setLayoutParams(new LinearLayout.LayoutParams(wide ? listWidth : -1, -1));
        listPane.setVisibility(wide || !chat ? View.VISIBLE : View.GONE);
        paneDivider.setVisibility(wide ? View.VISIBLE : View.GONE);
        chatPane.setVisibility(wide || chat ? View.VISIBLE : View.GONE);
        chatBody.setVisibility(chat ? View.VISIBLE : View.GONE);
        chatEmpty.setVisibility(chat ? View.GONE : View.VISIBLE);
        if (chatBack != null) chatBack.setVisibility(wide ? View.GONE : View.VISIBLE);

        boolean round = wear && config.isScreenRound();
        int chatWidth = wide ? screen - listWidth : screen;
        int side = (chatWidth - Math.min(chatWidth, dp(880))) / 2 + (wear ? roundInset() : dp(S3));
        int inner = chatWidth - 2 * side;
        chatList.setPadding(side, dp(S3), side, dp(S3));
        bubbleMax = Math.min(Math.round(inner * (wear ? 0.94f : 0.86f)), dp(640));
        cardWidth = inner > dp(600) ? dp(560) : -1;
        int edge = Math.max(dp(S1), side - dp(S2));
        int headerSide = round ? Math.round(screen * 0.17f) : wide ? side : edge;
        chatHeader.setPadding(headerSide, dp(wear ? 16 : S1), headerSide, dp(wear ? 2 : S1));
        int composerSide = round ? Math.round(screen * 0.13f) : edge;
        composer.setPadding(composerSide, dp(S1), composerSide, dp(wear ? 22 : S2));
        activityRow.setPadding(composerSide + dp(S2), dp(S1), composerSide + dp(S2), dp(2));
    }

    private void render() {
        if (shell == null) return;
        if (navMachine != null && !machines.contains(navMachine)) navMachine = null;
        applyLayout();
        if (listPane.getVisibility() == View.VISIBLE) renderList();
        if (!sessionId.isEmpty()) renderChat();
    }

    // ---------- Keyed lists ----------

    private static final class Item {
        final String key, sig;
        final Supplier<View> make;
        Item(String key, String sig, Supplier<View> make) { this.key = key; this.sig = sig; this.make = make; }
    }

    /** Updates a list in place: rows whose key and signature did not change keep their view (and its state). */
    private void reconcile(LinearLayout parent, List<Item> items) {
        Map<String, View> old = new HashMap<>();
        for (int i = 0; i < parent.getChildCount(); i++) {
            View child = parent.getChildAt(i);
            if (child.getTag() instanceof String[]) old.put(((String[]) child.getTag())[0], child);
        }
        Set<String> used = new HashSet<>();
        int index = 0;
        for (Item item : items) {
            if (!used.add(item.key)) continue;
            View view = old.get(item.key);
            if (view == null || !((String[]) view.getTag())[1].equals(item.sig)) {
                view = item.make.get();
                view.setTag(new String[] { item.key, item.sig });
                if (view.getLayoutParams() == null) view.setLayoutParams(Ui.fill(0, 0));
            }
            if (parent.getChildAt(index) != view) {
                if (view.getParent() == parent) parent.removeView(view);
                parent.addView(view, index);
            }
            index++;
        }
        while (parent.getChildCount() > index) parent.removeViewAt(parent.getChildCount() - 1);
    }

    private View keyed(LinearLayout parent, String key) {
        for (int i = 0; i < parent.getChildCount(); i++) {
            View child = parent.getChildAt(i);
            if (child.getTag() instanceof String[] && key.equals(((String[]) child.getTag())[0])) return child;
        }
        return null;
    }

    private Item section(String key, String title, int color) {
        return new Item(key, title + color, () -> {
            TextView label = u.strong(title.toUpperCase(new Locale("pt", "BR")), color, wear ? 11 : 12);
            label.setLetterSpacing(0.06f);
            if (wear) label.setGravity(Gravity.CENTER);
            label.setPadding(dp(S1), dp(S4), dp(S1), dp(S1));
            return label;
        });
    }

    private Item note(String key, String value, int color) {
        return new Item(key, value + color, () -> {
            TextView label = u.text(value, color, wear ? 13 : 14);
            if (wear) label.setGravity(Gravity.CENTER);
            label.setPadding(dp(S1), dp(S2), dp(S1), dp(S2));
            return label;
        });
    }

    private Item action(String key, String label, int style, String icon, Runnable click) {
        return new Item(key, label + style, () -> {
            View button = u.button(label, style, icon, click);
            button.setLayoutParams(Ui.fill(dp(S1), dp(S1)));
            return button;
        });
    }

    // ---------- Lists: home and PC ----------

    private void renderList() {
        boolean pc = navMachine != null;
        if (!wear) {
            listBack.setVisibility(pc ? View.VISIBLE : View.GONE);
            listSearch.setVisibility(machines.isEmpty() ? View.GONE : View.VISIBLE);
            listTitle.setText(pc ? navMachine.name : "Project OTG");
        }
        reconcile(listBox, pc ? machineItems(navMachine) : homeItems());
        updateSync();
    }

    private void goHome() {
        navMachine = null;
        if (listScroll != null) listScroll.scrollTo(0, 0);
        render();
    }

    private void openMachine(Client.Machine machine) {
        navMachine = machine;
        if (listScroll != null) listScroll.scrollTo(0, 0);
        render();
    }

    private void updateSync() {
        if (listSync == null) return;
        List<Client.Machine> scope = navMachine != null ? List.of(navMachine) : machines;
        long latest = 0; int failing = 0;
        for (Client.Machine machine : scope) {
            Long at = syncedAt.get(machine.id);
            if (at != null) latest = Math.max(latest, at);
            if (errors.containsKey(machine.id)) failing++;
        }
        String value; int color = MUTED;
        if (scope.isEmpty()) value = "";
        else if (failing == scope.size()) { value = "Sem conexão · tentando de novo"; color = DANGER; }
        else if (latest == 0) value = "Conectando…";
        else {
            long age = Math.max(0, System.currentTimeMillis() - latest) / 1000;
            value = age < 6 ? "Atualizado agora" : age < 60 ? "Atualizado há " + age + " s" : "Atualizado há " + age / 60 + " min";
            if (failing > 0) value += " · " + failing + " offline";
        }
        if (!value.contentEquals(listSync.getText())) listSync.setText(value);
        listSync.setTextColor(color);
        listSync.setVisibility(value.isEmpty() ? View.GONE : View.VISIBLE);
    }

    /** Wear has no fixed header: the title scrolls with the list and carries the sync line. */
    private Item wearTitle(String title) {
        return new Item("title", title, () -> {
            LinearLayout box = u.column();
            box.setGravity(Gravity.CENTER_HORIZONTAL);
            TextView name = u.strong(title, TEXT, 18);
            name.setGravity(Gravity.CENTER); name.setMaxLines(2);
            box.addView(name);
            listSync = u.line("", MUTED, 11);
            listSync.setGravity(Gravity.CENTER);
            box.addView(listSync);
            return box;
        });
    }

    private List<Item> homeItems() {
        List<Item> out = new ArrayList<>();
        if (wear) out.add(wearTitle("OTG"));
        if (machines.isEmpty()) {
            out.add(new Item("empty", client.hasLogin() + "/" + client.bridgeAvailable() + "/" + Client.phoneSharing(this), this::emptyHome));
            return out;
        }
        needItems(out, machines, true);
        if (!search.isEmpty()) {
            out.add(searchChip());
            int found = 0;
            for (Client.Machine machine : machines) for (JSONObject session : Client.list(inventory(machine).optJSONArray("sessions"))) {
                if (!normalize(caption(machine, session)).contains(normalize(search)) || found++ >= 40) continue;
                out.add(sessionItem("f:", machine, session, true));
            }
            if (found == 0) out.add(note("none", "Nada encontrado para “" + search + "”.", MUTED));
        } else {
            List<Target> active = new ArrayList<>();
            for (Client.Machine machine : machines) {
                long now = now(machine);
                for (JSONObject session : Client.list(inventory(machine).optJSONArray("sessions"))) {
                    State state = state(session, now);
                    if (state.busy || state.fresh) active.add(new Target(machine, session));
                }
            }
            active.sort((left, right) -> Long.compare(right.item.optLong("updated"), left.item.optLong("updated")));
            if (!active.isEmpty()) out.add(section("h:active", "Em andamento", MUTED));
            for (Target target : active.subList(0, Math.min(active.size(), wear ? 4 : 8))) out.add(sessionItem("a:", target.machine, target.item, true));
        }
        out.add(section("h:pcs", machines.size() == 1 ? "Seu PC" : "Seus PCs", MUTED));
        for (Client.Machine machine : machines) {
            out.add(machineItem(machine));
            String problem = errors.get(machine.id);
            if (machine.account && problem != null && problem.startsWith("Sessão expirada")) {
                out.add(action("relogin:" + machine.id, "Entrar novamente", FILLED, "otg_log_in", this::loginDialog));
            }
        }
        boolean favoritesTitle = false;
        for (Client.Machine machine : machines) for (JSONObject project : Client.list(inventory(machine).optJSONArray("projects"))) {
            if (!favorites.contains(projectKey(machine, project))) continue;
            if (!favoritesTitle) { out.add(section("h:fav", "Favoritos", MUTED)); favoritesTitle = true; }
            out.add(action("fav:" + projectKey(machine, project), project.optString("name") + " · " + machine.name, OUTLINE, null, () -> chooseProject(machine, project)));
        }
        if (wear) {
            out.add(section("h:more", "Mais", MUTED));
            out.add(action("voice", "Comando de voz", OUTLINE, "otg_mic", () -> speak(this::interpret)));
            out.add(action("menu", "Mais opções", OUTLINE, "otg_settings", this::moreMenu));
        }
        return out;
    }

    private View emptyHome() {
        LinearLayout box = u.column();
        box.setGravity(Gravity.CENTER_HORIZONTAL);
        box.setPadding(0, dp(wear ? S2 : 40), 0, 0);
        box.addView(u.icon("otg_monitor", BORDER, wear ? 28 : 44));
        TextView title = u.strong(client.hasLogin() ? "Nenhum PC cadastrado" : "Conecte seu primeiro PC", TEXT, wear ? 15 : 18);
        title.setGravity(Gravity.CENTER); title.setPadding(0, dp(S3), 0, dp(S1));
        box.addView(title);
        TextView body = u.text(client.hasLogin() ? "O servidor ainda não tem nenhum PC ligado a esta conta."
            : "Entre com a senha do site ou pareie um PC pelo código mostrado nele.", MUTED, wear ? 13 : 14);
        body.setGravity(Gravity.CENTER); body.setPadding(0, 0, 0, dp(S4));
        box.addView(body);
        box.addView(u.button(client.hasLogin() ? "Renovar login" : "Entrar com a senha do site", FILLED, "otg_log_in", this::loginDialog), Ui.fill(dp(S1), dp(S1)));
        box.addView(u.button("Parear por código", TONAL, "otg_plus", this::pairDialog), Ui.fill(dp(S1), dp(S1)));
        if (client.bridgeAvailable()) {
            if (wear) box.addView(u.button("Usar celular pareado", OUTLINE, null, this::useCompanion), Ui.fill(dp(S1), dp(S1)));
            else box.addView(u.button(Client.phoneSharing(this) ? "Desconectar relógio" : "Permitir relógio pareado", OUTLINE, "otg_clock", this::toggleWatch), Ui.fill(dp(S1), dp(S1)));
        }
        if (wear) box.addView(u.button("Mais opções", OUTLINE, "otg_settings", this::moreMenu), Ui.fill(dp(S1), dp(S1)));
        return box;
    }

    private Item searchChip() {
        return new Item("search", search, () -> {
            LinearLayout chip = u.row();
            chip.setMinimumHeight(dp(TOUCH));
            chip.setPadding(dp(S3), 0, dp(S1), 0);
            chip.setBackground(u.ripple(SURFACE, BORDER, RADIUS));
            chip.addView(u.icon("otg_search", MUTED, 16));
            TextView label = u.line("Busca: " + search, TEXT, 14);
            label.setPadding(dp(S2), 0, dp(S2), 0);
            chip.addView(label, Ui.weight());
            chip.addView(u.iconButton("otg_x", "Limpar busca", () -> { search = ""; render(); }, MUTED, Color.TRANSPARENT, 40));
            chip.setOnClickListener(v -> searchDialog());
            chip.setLayoutParams(Ui.fill(dp(S2), dp(S1)));
            return chip;
        });
    }

    /** "Precisa de você": every pending question or permission, answerable right in the list. */
    private void needItems(List<Item> out, List<Client.Machine> scope, boolean home) {
        List<Item> cards = new ArrayList<>();
        for (Client.Machine machine : scope) {
            JSONObject data = inventory(machine);
            List<JSONObject> sessions = Client.list(data.optJSONArray("sessions"));
            for (JSONObject pending : Client.list(data.optJSONArray("pending"))) {
                String id = pending.optString("id");
                if (id.isEmpty() || answered.contains(id)) continue;
                JSONObject session = find(sessions, pending.optString("session"));
                List<String> where = new ArrayList<>();
                if (session != null && !session.optString("title").isEmpty()) where.add(session.optString("title"));
                if (home) where.add(machine.name);
                if (session != null) where.add(projectName(machine, session.optString("project")));
                String caption = TextUtils.join(" · ", where);
                String target = pending.optString("session");
                cards.add(new Item("p:" + machine.id + "/" + id, "p", () -> pendingCard(machine, pending, caption,
                    target.isEmpty() ? null : () -> openSession(machine, target, null), -1)));
            }
        }
        if (cards.isEmpty()) return;
        out.add(section("need", "Precisa de você · " + cards.size(), WARN));
        out.addAll(cards);
    }

    private Item machineItem(Client.Machine machine) {
        String problem = errors.get(machine.id);
        boolean known = inventories.containsKey(machine.id);
        JSONObject data = inventory(machine);
        List<JSONObject> sessions = Client.list(data.optJSONArray("sessions"));
        int working = 0;
        for (JSONObject session : sessions) if (busy(session)) working++;
        JSONArray pending = data.optJSONArray("pending");
        int waiting = pending == null ? 0 : pending.length();
        List<String> parts = new ArrayList<>();
        if (problem != null) parts.add(problem);
        else if (!known) parts.add("Conectando…");
        else {
            if (working > 0) parts.add(working + " trabalhando");
            if (waiting > 0) parts.add(waiting + " aguardando você");
            parts.add(sessions.size() + (sessions.size() == 1 ? " sessão" : " sessões"));
        }
        String summary = TextUtils.join(" · ", parts);
        int tone = problem != null ? DANGER : !known ? MUTED : waiting > 0 ? WARN : working > 0 ? BUSY : ACCENT;
        boolean current = wide && machine == navMachine;
        return new Item("pc:" + machine.id, machine.name + "|" + summary + "|" + tone + "|" + current, () -> {
            LinearLayout row = u.row();
            row.setMinimumHeight(dp(wear ? 56 : 64));
            row.setPadding(dp(S3), dp(S2), dp(S2), dp(S2));
            row.setBackground(u.ripple(SURFACE, BORDER, RADIUS_CARD));
            row.setOnClickListener(v -> openMachine(machine));
            row.addView(u.icon("otg_monitor", tone, wear ? 20 : 24));
            LinearLayout texts = u.column();
            texts.setPadding(dp(S3), 0, dp(S2), 0);
            texts.addView(u.line(machine.name, TEXT, wear ? 15 : 16));
            ((TextView) texts.getChildAt(0)).setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
            TextView sub = u.text(summary, problem != null ? DANGER : MUTED, wear ? 12 : 13);
            sub.setMaxLines(2); sub.setEllipsize(TextUtils.TruncateAt.END);
            texts.addView(sub);
            row.addView(texts, Ui.weight());
            if (!wear) row.addView(u.icon("otg_chevron_right", MUTED, 20));
            row.setLayoutParams(Ui.fill(dp(S1), dp(S1)));
            return row;
        });
    }

    private List<Item> machineItems(Client.Machine machine) {
        List<Item> out = new ArrayList<>();
        if (wear) out.add(wearTitle(machine.name));
        String problem = errors.get(machine.id);
        if (problem != null) {
            out.add(new Item("problem", problem, () -> banner(problem)));
            if (machine.account && problem.startsWith("Sessão expirada")) out.add(action("relogin", "Entrar novamente", FILLED, "otg_log_in", this::loginDialog));
        }
        if (!inventories.containsKey(machine.id)) {
            if (problem == null) out.add(note("loading", "Conectando ao PC…", MUTED));
            return out;
        }
        JSONObject data = inventory(machine);
        long now = now(machine);
        needItems(out, List.of(machine), false);
        List<JSONObject> sessions = Client.list(data.optJSONArray("sessions"));
        List<JSONObject> projects = Client.list(data.optJSONArray("projects"));

        Map<String, Integer> activeByAgent = new HashMap<>();
        for (JSONObject session : sessions) if (busy(session) || "aguardando".equals(session.optString("status"))) activeByAgent.merge(session.optString("agent"), 1, Integer::sum);
        if (wear) {
            out.add(action("tabs", agentName(ide), OUTLINE, "otg_chevron_right", () -> { ide = ideTabs.get((ideTabs.indexOf(ide) + 1) % ideTabs.size()); render(); }));
        } else {
            StringBuilder sig = new StringBuilder(ide);
            for (String id : ideTabs) sig.append('/').append(activeByAgent.getOrDefault(id, 0));
            out.add(new Item("tabs", sig.toString(), () -> {
                LinearLayout tabs = u.row();
                tabs.setPadding(dp(S1), dp(S1), dp(S1), dp(S1));
                tabs.setBackground(u.rounded(SURFACE, BORDER, RADIUS_CARD));
                for (String id : ideTabs) {
                    boolean on = id.equals(ide);
                    int count = activeByAgent.getOrDefault(id, 0);
                    TextView tab = u.strong((id.equals("claude") ? "Claude" : agentName(id)) + (count > 0 ? " · " + count : ""), on ? ACCENT_INK : TEXT, 14);
                    tab.setGravity(Gravity.CENTER); tab.setSingleLine(true);
                    tab.setMinHeight(dp(40));
                    tab.setBackground(u.ripple(on ? ACCENT : Color.TRANSPARENT, 0, RADIUS));
                    tab.setOnClickListener(v -> { ide = id; render(); });
                    tabs.addView(tab, Ui.weight());
                }
                tabs.setLayoutParams(Ui.fill(dp(S2), dp(S1)));
                return tabs;
            }));
        }
        if (!search.isEmpty()) out.add(searchChip());
        out.add(new Item("actions", ide + projects.size(), () -> {
            LinearLayout row = wear ? u.column() : u.row();
            View start = u.button("Nova sessão", FILLED, "otg_plus", () -> choose("Escolher projeto",
                Client.list(inventory(machine).optJSONArray("projects")), p -> p.optString("name"), p -> start(machine, p, ide, "")));
            View board = u.button("Quadro GitHub", TONAL, "otg_kanban", () -> openBoard(machine));
            if (wear) { row.addView(start, Ui.fill(dp(S1), dp(S1))); row.addView(board, Ui.fill(dp(S1), dp(S1))); }
            else {
                LinearLayout.LayoutParams left = Ui.weight(); left.setMarginEnd(dp(S2));
                row.addView(start, left); row.addView(board, Ui.weight());
                row.setLayoutParams(Ui.fill(dp(S1), dp(S1)));
            }
            return row;
        }));

        List<Object[]> groups = new ArrayList<>();
        for (JSONObject project : projects) {
            List<JSONObject> rows = new ArrayList<>();
            for (JSONObject session : sessions) {
                if (ide.equals(session.optString("agent")) && project.optString("id").equals(session.optString("project"))
                    && (search.isEmpty() || normalize(caption(machine, session)).contains(normalize(search)))) rows.add(session);
            }
            if (rows.isEmpty()) continue;
            rows.sort((left, right) -> Long.compare(right.optLong("updated"), left.optLong("updated")));
            groups.add(new Object[] { project, rows });
        }
        groups.sort((left, right) -> Long.compare(latest(right), latest(left)));
        for (int rank = 0; rank < groups.size(); rank++) {
            JSONObject project = (JSONObject) groups.get(rank)[0];
            @SuppressWarnings("unchecked") List<JSONObject> rows = (List<JSONObject>) groups.get(rank)[1];
            String key = projectKey(machine, project);
            int active = 0;
            for (JSONObject row : rows) if (busy(row) || "aguardando".equals(row.optString("status"))) active++;
            Boolean choice = toggled.get(key);
            boolean open = !search.isEmpty() || (choice != null ? choice : rank < 2 || active > 0);
            int working = active;
            out.add(new Item("proj:" + key, project.optString("name") + "|" + rows.size() + "|" + open + "|" + active + "|" + ide,
                () -> projectHeader(machine, project, rows.size(), working, open)));
            if (!open) continue;
            int limit = getPreferences(MODE_PRIVATE).getInt("limit/" + key, wear ? 3 : 5);
            String listKey = key + "/" + ide;
            int count = shown.getOrDefault(listKey, limit);
            for (JSONObject row : rows.subList(0, Math.min(count, rows.size()))) out.add(sessionItem("s:", machine, row, false));
            if (rows.size() > count) out.add(action("more:" + listKey + ":" + count, "Ver mais (" + (rows.size() - count) + ")", GHOST, null,
                () -> { shown.put(listKey, count + limit); render(); }));
            if (wear) out.add(action("new:" + key, "Novo prompt", TONAL, "otg_plus", () -> start(machine, project, ide, "")));
        }
        if (groups.isEmpty()) out.add(note("none", search.isEmpty()
            ? "Nenhuma sessão de " + agentName(ide) + " neste PC ainda. Toque em Nova sessão para começar."
            : "Nada encontrado para “" + search + "”.", MUTED));
        if (!wear && !projects.isEmpty()) out.add(action("projects", "Todos os projetos (" + projects.size() + ")", GHOST, null,
            () -> choose("Projetos de " + machine.name, Client.list(inventory(machine).optJSONArray("projects")), p -> p.optString("name"), p -> chooseProject(machine, p))));
        if (wear) out.add(action("home", "Todos os PCs", GHOST, "otg_back", this::goHome));
        return out;
    }

    private static long latest(Object[] group) {
        @SuppressWarnings("unchecked") List<JSONObject> rows = (List<JSONObject>) group[1];
        return rows.isEmpty() ? 0 : rows.get(0).optLong("updated");
    }

    private View banner(String problem) {
        LinearLayout box = u.row();
        box.setPadding(dp(S3), dp(S3), dp(S3), dp(S3));
        box.setBackground(u.rounded(DANGER_BG, DANGER_LINE, RADIUS));
        box.addView(u.icon("otg_alert", DANGER, 18));
        TextView text = u.text(problem, TEXT, wear ? 13 : 14);
        text.setPadding(dp(S2), 0, 0, 0);
        box.addView(text, Ui.weight());
        box.setLayoutParams(Ui.fill(dp(S2), dp(S1)));
        return box;
    }

    private View projectHeader(Client.Machine machine, JSONObject project, int total, int active, boolean open) {
        String key = projectKey(machine, project);
        LinearLayout header = u.row();
        header.setMinimumHeight(dp(TOUCH));
        header.setPadding(dp(S2), 0, dp(wear ? S2 : 0), 0);
        header.setBackground(u.ripple(SURFACE, 0, RADIUS));
        header.setOnClickListener(v -> { toggled.put(key, !open); render(); });
        header.setContentDescription(project.optString("name") + (open ? ", recolher" : ", expandir"));
        header.addView(u.icon(open ? "otg_chevron_down" : "otg_chevron_right", MUTED, 18));
        TextView name = u.line(project.optString("name"), TEXT, wear ? 14 : 15);
        name.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        name.setPadding(dp(S2), 0, dp(S2), 0);
        header.addView(name, Ui.weight());
        if (active > 0) {
            TextView live = u.strong(String.valueOf(active), BUSY, 12);
            live.setPadding(dp(S2), dp(2), dp(S2), dp(2));
            live.setBackground(u.rounded(SURFACE_2, 0, 99));
            LinearLayout.LayoutParams gap = new LinearLayout.LayoutParams(-2, -2); gap.setMarginEnd(dp(S1));
            header.addView(live, gap);
        }
        TextView count = u.text(String.valueOf(total), MUTED, 12);
        count.setPadding(dp(S2), dp(2), dp(S2), dp(2));
        count.setBackground(u.rounded(SURFACE_2, 0, 99));
        header.addView(count);
        if (!wear) {
            header.addView(u.iconButton("otg_plus", "Novo prompt em " + project.optString("name"), () -> start(machine, project, ide, ""), ACCENT, Color.TRANSPARENT, TOUCH));
            header.addView(u.iconButton("otg_more", "Opções de " + project.optString("name"), () -> chooseProject(machine, project), MUTED, Color.TRANSPARENT, TOUCH));
        }
        header.setLayoutParams(Ui.fill(dp(S2), dp(2)));
        return header;
    }

    // ---------- Session state ----------

    private static final class State {
        String icon = "otg_message", label = "", time = "";
        int color = MUTED;
        boolean busy, fresh, neutral;
    }

    private static String phase(JSONObject activity) {
        if (activity == null) return "Respondendo…";
        String label = activity.optString("label").trim();
        switch (activity.optString("phase")) {
            case "starting": return "Iniciando…";
            case "thinking": return "Pensando…";
            case "writing": return "Escrevendo…";
            case "tool": return label.isEmpty() ? "Executando…" : "Executando · " + label;
            default: return label.isEmpty() ? "Trabalhando…" : label;
        }
    }

    private static String phaseIcon(JSONObject activity) {
        switch (activity == null ? "" : activity.optString("phase")) {
            case "thinking": return "otg_sparkles";
            case "writing": return "otg_pencil";
            case "tool": return "otg_tool";
            default: return "otg_loader";
        }
    }

    /** What a session is doing right now, plus when it last answered. Every field is optional on older hosts. */
    private State state(JSONObject session, long now) {
        State state = new State();
        String status = session.optString("status");
        JSONObject activity = session.optJSONObject("activity");
        long finished = session.optLong("finished"), replied = session.optLong("answered"), updated = session.optLong("updated");
        if (status.equals("aguardando")) {
            // Waiting on the user outranks whatever tool the agent paused on.
            state.color = WARN; state.icon = "otg_help"; state.label = "Aguardando você";
        } else if (activity != null || status.equals("em execução")) {
            state.busy = true; state.color = BUSY; state.icon = phaseIcon(activity); state.label = phase(activity);
        } else if (status.equals("ativa fora do OTG")) {
            state.icon = "otg_tool";
            if ("busy".equals(session.optString("live"))) { state.busy = true; state.color = BUSY; state.label = "Trabalhando no terminal do PC"; }
            else { state.color = ACCENT; state.label = "Aberta no terminal do PC"; }
        } else if (status.equals("erro")) {
            state.color = DANGER; state.icon = "otg_alert"; state.label = "Erro";
        } else if (finished > 0 && now - finished < FRESH && !status.equals("interrompida")) {
            state.fresh = true; state.color = ACCENT; state.icon = "otg_check_circle"; state.label = "Acabou de terminar";
        } else if (status.equals("interrompida")) {
            state.icon = "otg_stop"; state.label = "Interrompida";
        } else if (status.equals("pronta")) {
            state.neutral = true; state.icon = "otg_check_circle"; state.label = "Pronta";
        } else if (status.equals("histórico local") || status.equals("atividade desconhecida")) {
            state.neutral = true; state.icon = "otg_history"; state.label = "Histórico";
        } else {
            state.neutral = true; state.label = status;
        }
        if (!state.busy) {
            if (replied > 0) state.time = "Respondeu " + when(replied, now);
            else if (finished > 0) state.time = "Terminou " + when(finished, now);
            else if (updated > 0) state.time = "Última atividade " + when(updated, now);
        }
        return state;
    }

    private CharSequence stateLine(State state) {
        SpannableStringBuilder out = new SpannableStringBuilder();
        if (!(state.neutral && !state.time.isEmpty()) && !state.label.isEmpty()) {
            out.append(state.label);
            out.setSpan(new ForegroundColorSpan(state.color), 0, out.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        }
        if (!state.time.isEmpty()) { if (out.length() > 0) out.append(" · "); out.append(state.time); }
        return out;
    }

    private static String clockTime(Calendar at) {
        return String.format(Locale.ROOT, "%02d:%02d", at.get(Calendar.HOUR_OF_DAY), at.get(Calendar.MINUTE));
    }

    /** "hoje às 14:32", "ontem às 09:10" or "12/11 às 18:04". */
    private static String when(long at, long now) {
        Calendar then = Calendar.getInstance(), today = Calendar.getInstance();
        then.setTimeInMillis(at); today.setTimeInMillis(now);
        String time = clockTime(then);
        if (sameDay(then, today)) return "hoje às " + time;
        Calendar yesterday = (Calendar) today.clone();
        yesterday.add(Calendar.DAY_OF_YEAR, -1);
        if (sameDay(then, yesterday)) return "ontem às " + time;
        String date = String.format(Locale.ROOT, "%02d/%02d", then.get(Calendar.DAY_OF_MONTH), then.get(Calendar.MONTH) + 1);
        if (then.get(Calendar.YEAR) != today.get(Calendar.YEAR)) date += "/" + String.format(Locale.ROOT, "%02d", then.get(Calendar.YEAR) % 100);
        return date + " às " + time;
    }

    private static boolean sameDay(Calendar left, Calendar right) {
        return left.get(Calendar.YEAR) == right.get(Calendar.YEAR) && left.get(Calendar.DAY_OF_YEAR) == right.get(Calendar.DAY_OF_YEAR);
    }

    private static String stamp(long at, long now) {
        Calendar then = Calendar.getInstance(), today = Calendar.getInstance();
        then.setTimeInMillis(at); today.setTimeInMillis(now);
        return sameDay(then, today) ? clockTime(then) : when(at, now);
    }

    private static String elapsed(long millis) {
        long seconds = Math.max(0, millis / 1000);
        return seconds >= 3600 ? String.format(Locale.ROOT, "%d:%02d:%02d", seconds / 3600, seconds / 60 % 60, seconds % 60)
            : String.format(Locale.ROOT, "%d:%02d", seconds / 60, seconds % 60);
    }

    private Item sessionItem(String prefix, Client.Machine machine, JSONObject session, boolean place) {
        State state = state(session, now(machine));
        String id = session.optString("id");
        String title = session.optString("title").isEmpty() ? "Sem título" : session.optString("title");
        CharSequence line = stateLine(state);
        String where = place ? projectName(machine, session.optString("project")) + " · " + machine.name + " · " + agentName(session.optString("agent")) : "";
        boolean current = wide && machine == selected && id.equals(sessionId);
        String sig = title + "|" + line + "|" + where + "|" + state.icon + "|" + state.color + "|" + current;
        return new Item(prefix + machine.id + "/" + id, sig, () -> {
            LinearLayout row = u.row();
            row.setMinimumHeight(dp(wear ? 52 : 56));
            row.setPadding(dp(S3), dp(6), dp(S3), dp(6));
            row.setBackground(u.ripple(current ? SURFACE_2 : Color.TRANSPARENT, 0, RADIUS));
            row.setOnClickListener(v -> openSession(machine, id, null));
            row.addView(u.icon(state.icon, state.color, wear ? 18 : 20));
            LinearLayout texts = u.column();
            texts.setPadding(dp(S3), 0, 0, 0);
            TextView main = u.text(title, TEXT, wear ? 14 : 15);
            main.setMaxLines(wear ? 2 : 1); main.setEllipsize(TextUtils.TruncateAt.END);
            texts.addView(main);
            if (line.length() > 0) {
                TextView sub = u.text(line, MUTED, wear ? 12 : 13);
                sub.setMaxLines(2); sub.setEllipsize(TextUtils.TruncateAt.END);
                texts.addView(sub);
            }
            if (!where.isEmpty()) texts.addView(u.line(where, MUTED, 12));
            row.addView(texts, Ui.weight());
            return row;
        });
    }

    // ---------- Pending cards (questions, permissions, forms) ----------

    private void decide(Client.Machine machine, String id, JSONObject body, View card) {
        Ui.enable(card, false);
        card.setAlpha(0.55f);
        hideKeyboard(card);
        run(() -> client.post(machine, "/v1/decision", body), result -> {
            answered.add(id);
            haptic();
            feedVersion = "";
            render();
            refreshNow();
        }, failure -> {
            Ui.enable(card, true);
            card.setAlpha(1f);
            error(failure);
        });
    }

    private void hideKeyboard(View view) {
        InputMethodManager keyboard = getSystemService(InputMethodManager.class);
        if (keyboard != null) keyboard.hideSoftInputFromWindow(view.getWindowToken(), 0);
    }

    private void focus(EditText field) {
        field.requestFocus();
        InputMethodManager keyboard = getSystemService(InputMethodManager.class);
        if (keyboard != null) field.post(() -> keyboard.showSoftInput(field, 0));
    }

    /**
     * A pending request rendered inline. Lists key these cards by pending id and never rebuild them,
     * so a poll cannot wipe the option the user picked or the text being typed.
     */
    private View pendingCard(Client.Machine machine, JSONObject pending, String caption, Runnable open, int width) {
        String id = pending.optString("id"), kind = pending.optString("kind");
        boolean permission = kind.equals("permission");
        LinearLayout card = u.column();
        card.setPadding(dp(S3), dp(S3), dp(S3), dp(S3));
        card.setBackground(u.rounded(SURFACE, WARN_LINE, RADIUS_CARD));
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(width, -2);
        params.setMargins(0, dp(S1), 0, dp(S2));
        card.setLayoutParams(params);

        LinearLayout head = u.row();
        head.addView(u.icon(permission ? "otg_shield" : "otg_help", WARN, 18));
        String fallback = permission ? "Pedido de permissão" : "Pergunta";
        TextView title = u.strong(pending.optString("title", fallback).isEmpty() ? fallback : pending.optString("title", fallback), TEXT, wear ? 14 : 15);
        title.setPadding(dp(S2), 0, 0, 0);
        head.addView(title, Ui.weight());
        card.addView(head);
        if (!caption.isEmpty()) {
            LinearLayout where = u.row();
            where.setMinimumHeight(dp(open == null ? 0 : 36));
            TextView text = u.text(caption, MUTED, 12);
            text.setMaxLines(2); text.setEllipsize(TextUtils.TruncateAt.END);
            where.addView(text, Ui.weight());
            if (open != null) {
                where.addView(u.icon("otg_chevron_right", MUTED, 16));
                where.setBackground(u.ripple(Color.TRANSPARENT, 0, S2));
                where.setContentDescription("Abrir conversa: " + caption);
                where.setOnClickListener(v -> open.run());
            }
            card.addView(where);
        }
        if (permission) permissionBody(card, machine, pending);
        else {
            List<JSONObject> questions = Client.list(pending.optJSONArray("questions"));
            Map<String, Work<Object>> fields = new LinkedHashMap<>();
            boolean instant = kind.equals("question") && questions.size() == 1 && !questions.get(0).optBoolean("multiSelect");
            if (kind.equals("question")) {
                for (JSONObject question : questions) questionBlock(card, machine, id, question, instant, questions.size() == 1 && question.optString("question").equals(pending.optString("title")), fields);
            } else formBody(card, pending.optJSONObject("schema"), fields);
            if (!instant) {
                card.addView(u.button("Enviar resposta", FILLED, "otg_send", () -> {
                    JSONObject answers = new JSONObject();
                    try {
                        for (Map.Entry<String, Work<Object>> entry : fields.entrySet()) {
                            Object value = entry.getValue().run();
                            if (value != null) answers.put(entry.getKey(), value);
                        }
                    } catch (Exception invalid) {
                        notifyUser(kind.equals("question") ? "Responda todas as perguntas antes de enviar." : "Confira o formato das respostas e os campos obrigatórios.");
                        return;
                    }
                    decide(machine, id, Client.json("pending", id, "answers", answers), card);
                }), Ui.fill(dp(S3), 0));
            }
            card.addView(u.button(kind.equals("question") ? "Cancelar pergunta" : "Cancelar", GHOST, null,
                () -> confirm("Cancelar esta pergunta?", "O agente segue sem a sua resposta.", () -> decide(machine, id, Client.json("pending", id, "cancelled", true), card))),
                Ui.fill(dp(S1), 0));
        }
        return card;
    }

    private View codeBox(String value, int color, float size) {
        TextView view = u.mono(value, color, size);
        view.setPadding(dp(10), dp(S2), dp(10), dp(S2));
        view.setBackground(u.rounded(BG, BORDER, 10));
        view.setTextIsSelectable(!wear);
        view.setLayoutParams(Ui.fill(dp(S2), 0));
        return view;
    }

    private void permissionBody(LinearLayout card, Client.Machine machine, JSONObject pending) {
        String id = pending.optString("id");
        String summary = pending.optString("summary").trim(), more = pending.optString("detail").trim();
        if (summary.isEmpty() && !more.isEmpty() && more.length() <= 220) { summary = more; more = ""; }
        if (!summary.isEmpty()) {
            TextView box = (TextView) codeBox(summary, TEXT, wear ? 12 : 13);
            box.setMaxLines(wear ? 5 : 8); box.setEllipsize(TextUtils.TruncateAt.END);
            box.setTextIsSelectable(false);
            card.addView(box);
        }
        if (!more.isEmpty() && !more.equals(summary)) {
            View full = codeBox(more, MUTED, wear ? 11 : 12);
            full.setVisibility(View.GONE);
            LinearLayout toggle = u.row();
            toggle.setMinimumHeight(dp(40));
            ImageView chevron = u.icon("otg_chevron_right", MUTED, 16);
            TextView label = u.text("Ver detalhes", MUTED, 13);
            label.setPadding(dp(S1), 0, 0, 0);
            toggle.addView(chevron); toggle.addView(label, Ui.weight());
            toggle.setBackground(u.ripple(Color.TRANSPARENT, 0, S2));
            toggle.setOnClickListener(v -> {
                boolean show = full.getVisibility() != View.VISIBLE;
                full.setVisibility(show ? View.VISIBLE : View.GONE);
                chevron.setImageResource(u.drawable(show ? "otg_chevron_down" : "otg_chevron_right"));
                label.setText(show ? "Ocultar detalhes" : "Ver detalhes");
            });
            card.addView(toggle, Ui.fill(dp(S1), 0));
            card.addView(full);
        }
        List<JSONObject> options = Client.list(pending.optJSONArray("options"));
        if (options.isEmpty()) {
            TextView warn = u.text("O conteúdo é longo demais para aprovar daqui. Revise no PC ou negue o pedido.", MUTED, 13);
            warn.setPadding(0, dp(S2), 0, 0);
            card.addView(warn);
        }
        boolean deny = false, primary = false;
        for (JSONObject option : options) {
            String kind = option.optString("kind"), label = option.optString("label"), optionId = option.optString("id");
            if (kind.isEmpty()) {
                // Hosts older than the scoped permissions only sent id + label.
                String hint = (optionId + " " + label).toLowerCase(Locale.ROOT);
                kind = hint.matches(".*(deny|reject|decline|neg|recus).*") ? "deny" : hint.matches(".*(always|sempre).*") ? "always"
                    : hint.matches(".*(session|conversa|sess).*") ? "session" : primary ? "session" : "once";
            }
            int style = kind.equals("deny") ? DANGER_STYLE : kind.equals("once") && !primary ? FILLED : TONAL;
            if (kind.equals("deny")) deny = true;
            if (style == FILLED) primary = true;
            if (wear) label = kind.equals("once") ? "Permitir" : kind.equals("session") ? "Nesta conversa" : kind.equals("always") ? "Sempre" : kind.equals("deny") ? "Negar" : label;
            if (label.isEmpty()) label = kind.equals("deny") ? "Negar" : "Permitir";
            card.addView(u.button(label, style, null, () -> decide(machine, id, Client.json("pending", id, "option", optionId), card)), Ui.fill(dp(S2), 0));
        }
        if (!deny) card.addView(u.button("Negar", DANGER_STYLE, null, () -> decide(machine, id, Client.json("pending", id, "cancelled", true), card)), Ui.fill(dp(S2), 0));
    }

    private LinearLayout optionView(String label, String description, boolean selectable) {
        LinearLayout row = u.row();
        row.setMinimumHeight(dp(TOUCH));
        row.setPadding(dp(S3), dp(S2), dp(S3), dp(S2));
        row.setBackground(u.ripple(SURFACE_2, BORDER, RADIUS));
        row.setClickable(true); row.setFocusable(true);
        LinearLayout texts = u.column();
        texts.addView(u.strong(label, TEXT, wear ? 14 : 15));
        if (!description.isEmpty()) {
            TextView more = u.text(description, MUTED, wear ? 12 : 13);
            if (wear) { more.setMaxLines(3); more.setEllipsize(TextUtils.TruncateAt.END); }
            texts.addView(more);
        }
        row.addView(texts, Ui.weight());
        if (selectable) {
            ImageView check = u.icon("otg_check", ACCENT, 18);
            check.setVisibility(View.INVISIBLE);
            row.addView(check);
            row.setTag(check);
        }
        row.setContentDescription(description.isEmpty() ? label : label + ". " + description);
        row.setLayoutParams(Ui.fill(dp(S2), 0));
        return row;
    }

    private void mark(LinearLayout option, boolean on) {
        option.setBackground(u.ripple(on ? ACCENT_SOFT : SURFACE_2, on ? ACCENT : BORDER, RADIUS));
        if (option.getTag() instanceof View) ((View) option.getTag()).setVisibility(on ? View.VISIBLE : View.INVISIBLE);
        option.setSelected(on);
    }

    /** One question: tappable options plus a free-text "Outra resposta". Single-select alone answers on tap. */
    private void questionBlock(LinearLayout card, Client.Machine machine, String id, JSONObject question, boolean instant, boolean titled, Map<String, Work<Object>> fields) {
        String key = question.optString("question");
        boolean multi = question.optBoolean("multiSelect");
        if (!question.optString("header").isEmpty()) {
            TextView chip = u.strong(question.optString("header").toUpperCase(new Locale("pt", "BR")), MUTED, 11);
            chip.setLetterSpacing(0.06f); chip.setPadding(0, dp(S3), 0, 0);
            card.addView(chip);
        }
        if (!titled && !key.isEmpty()) {
            TextView text = u.text(key, TEXT, wear ? 14 : 15);
            text.setPadding(0, dp(S2), 0, 0);
            card.addView(text);
        }
        if (multi) {
            TextView hint = u.text("Escolha uma ou mais opções.", MUTED, 12);
            hint.setPadding(0, dp(S1), 0, 0);
            card.addView(hint);
        }
        Set<String> chosen = new LinkedHashSet<>();
        Map<String, LinearLayout> views = new LinkedHashMap<>();
        for (JSONObject option : Client.list(question.optJSONArray("options"))) {
            String label = option.optString("label");
            if (label.isEmpty() || views.containsKey(label)) continue;
            LinearLayout view = optionView(label, option.optString("description"), !instant);
            views.put(label, view);
            view.setOnClickListener(v -> {
                if (instant) { decide(machine, id, Client.json("pending", id, "answers", Client.json(key, label)), card); return; }
                if (multi) { if (!chosen.add(label)) chosen.remove(label); }
                else { boolean was = chosen.contains(label); chosen.clear(); if (!was) chosen.add(label); }
                for (Map.Entry<String, LinearLayout> entry : views.entrySet()) mark(entry.getValue(), chosen.contains(entry.getKey()));
            });
            card.addView(view);
        }
        EditText custom = u.input(views.isEmpty() ? "Sua resposta" : "Outra resposta", "", true);
        LinearLayout typing = new LinearLayout(this);
        typing.setOrientation(LinearLayout.HORIZONTAL); typing.setGravity(Gravity.BOTTOM);
        typing.addView(custom, Ui.weight());
        if (instant) {
            ImageButton send = u.iconButton("otg_send", "Enviar resposta", () -> {
                String value = custom.getText().toString().trim();
                if (value.isEmpty()) { notifyUser("Escreva a resposta."); return; }
                decide(machine, id, Client.json("pending", id, "answers", Client.json(key, value)), card);
            }, ACCENT_INK, ACCENT, TOUCH);
            ((LinearLayout.LayoutParams) send.getLayoutParams()).setMarginStart(dp(S2));
            typing.addView(send);
        }
        typing.setLayoutParams(Ui.fill(dp(S2), 0));
        card.addView(typing);
        if (!views.isEmpty()) {
            typing.setVisibility(View.GONE);
            View other = u.button("Outra resposta", OUTLINE, "otg_pencil", () -> {});
            other.setOnClickListener(v -> { other.setVisibility(View.GONE); typing.setVisibility(View.VISIBLE); focus(custom); });
            card.addView(other, Ui.fill(dp(S2), 0));
        }
        fields.put(key, () -> {
            String typed = custom.getText().toString().trim();
            if (multi) {
                JSONArray values = new JSONArray();
                for (String label : chosen) values.put(label);
                if (!typed.isEmpty()) values.put(typed);
                if (values.length() == 0) throw new IllegalArgumentException();
                return values;
            }
            if (!typed.isEmpty()) return typed;
            if (chosen.isEmpty()) throw new IllegalArgumentException();
            return chosen.iterator().next();
        });
    }

    private void formBody(LinearLayout card, JSONObject schema, Map<String, Work<Object>> fields) {
        JSONObject properties = schema == null ? null : schema.optJSONObject("properties");
        if (properties == null) return;
        Set<String> required = new HashSet<>();
        JSONArray needed = schema.optJSONArray("required");
        if (needed != null) for (int i = 0; i < needed.length(); i++) required.add(needed.optString(i));
        for (Iterator<String> keys = properties.keys(); keys.hasNext();) {
            String key = keys.next();
            JSONObject value = properties.optJSONObject(key);
            if (value == null) continue;
            String type = value.optString("type");
            boolean must = required.contains(key);
            TextView name = u.text(value.optString("title", key) + (must ? " *" : ""), TEXT, wear ? 13 : 14);
            name.setPadding(0, dp(S3), 0, 0);
            card.addView(name);
            JSONArray options = value.optJSONArray("enum");
            if (options != null && options.length() > 0) {
                String[] picked = { null };
                List<LinearLayout> views = new ArrayList<>();
                for (int i = 0; i < options.length(); i++) {
                    Object option = options.opt(i);
                    LinearLayout view = optionView(String.valueOf(option), "", true);
                    views.add(view);
                    view.setOnClickListener(v -> {
                        picked[0] = view.isSelected() ? null : String.valueOf(option);
                        for (LinearLayout other : views) mark(other, other == view && picked[0] != null);
                    });
                    card.addView(view);
                }
                fields.put(key, () -> {
                    if (picked[0] == null) { if (must) throw new IllegalArgumentException(); return null; }
                    for (int i = 0; i < options.length(); i++) if (String.valueOf(options.opt(i)).equals(picked[0])) return options.opt(i);
                    return picked[0];
                });
                continue;
            }
            EditText input = u.input(type.equals("boolean") ? "sim ou não" : type.equals("integer") || type.equals("number") ? "Número" : "Resposta", "", false);
            card.addView(input, Ui.fill(dp(S1), 0));
            fields.put(key, () -> {
                String entered = text(input).trim();
                if (entered.isEmpty()) { if (must) throw new IllegalArgumentException(); return null; }
                switch (type) {
                    case "integer": return Long.valueOf(entered);
                    case "number": return Double.valueOf(entered.replace(',', '.'));
                    case "boolean":
                        if (Set.of("true", "sim", "s").contains(normalize(entered))) return true;
                        if (Set.of("false", "nao", "n").contains(normalize(entered))) return false;
                        throw new IllegalArgumentException();
                    default: return entered;
                }
            });
        }
    }

    // ---------- Chat ----------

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

    private void setMeta(String icon, int tint, CharSequence text) {
        chatMetaIcon.setImageResource(u.drawable(icon));
        chatMetaIcon.setImageTintList(ColorStateList.valueOf(tint));
        chatMeta.setText(text);
    }

    private void updateActivity() {
        if (activityRow == null) return;
        JSONObject session = detail == null || sessionId.isEmpty() ? null : detail.optJSONObject("session");
        JSONObject activity = session == null ? null : detail.optJSONObject("activity");
        boolean running = session != null && (detail.optBoolean("running") || activity != null) || sending;
        boolean waiting = false;
        for (JSONObject entry : Client.list(detail == null ? null : detail.optJSONArray("pending"))) if (!answered.contains(entry.optString("id"))) waiting = true;
        String value = waiting ? "Aguardando sua resposta" : sending && activity == null ? "Enviando…" : phase(activity);
        long since = activity == null || waiting ? 0 : activity.optLong("since");
        if (since > 0) value += " · " + elapsed(now(selected) - since);
        // The watch has no room for a second status line: the header already names the phase, and a pending card speaks for itself.
        if (!running || wear && (waiting || since == 0)) { activityRow.setVisibility(View.GONE); return; }
        if (wear) value = elapsed(now(selected) - since);
        activityText.setTextColor(waiting ? WARN : BUSY);
        if (!value.contentEquals(activityText.getText())) activityText.setText(value);
        activityRow.setVisibility(View.VISIBLE);
    }

    private void renderChat() {
        JSONObject session = detail == null ? null : detail.optJSONObject("session");
        String problem = selected == null ? null : errors.get(selected.id);
        if (session == null || selected == null) {
            JSONObject known = selected == null ? null : find(Client.list(inventory(selected).optJSONArray("sessions")), sessionId);
            chatTitle.setText(known == null || known.optString("title").isEmpty() ? "Sessão" : known.optString("title"));
            setMeta(problem == null ? "otg_loader" : "otg_alert", problem == null ? MUTED : DANGER, problem == null ? "Carregando conversa…" : problem);
            chatMeta.setTextColor(problem == null ? MUTED : DANGER);
            chatStop.setVisibility(View.GONE);
            composer.setVisibility(View.GONE);
            updateActivity();
            sendState();
            return;
        }
        long now = now(selected);
        boolean running = detail.optBoolean("running");
        JSONObject activity = detail.optJSONObject("activity");
        JSONObject view = session;
        try {
            view = new JSONObject(session.toString());
            if (activity != null) view.put("activity", activity);
            else if (running && !"aguardando".equals(session.optString("status"))) view.put("status", "em execução");
        } catch (Exception ignored) {}
        State state = state(view, now);
        chatTitle.setText(session.optString("title").isEmpty() ? "Sessão" : session.optString("title"));
        chatMeta.setTextColor(MUTED);
        if (problem != null) { setMeta("otg_alert", DANGER, "Sem conexão · " + problem); chatMeta.setTextColor(DANGER); }
        else {
            SpannableStringBuilder meta = new SpannableStringBuilder(stateLine(state));
            if (!wear) meta.append(" · ").append(selected.name).append(" · ").append(agentName(session.optString("agent")));
            setMeta(state.icon, state.color, meta);
        }
        chatStop.setVisibility(running ? View.VISIBLE : View.GONE);
        boolean hook = session.optBoolean("hook"), fork = forkMode(session);
        boolean asking = false;
        for (JSONObject entry : Client.list(detail.optJSONArray("pending"))) if (!answered.contains(entry.optString("id"))) asking = true;
        // On the watch a pending card takes the whole screen; the composer returns once it is answered.
        composer.setVisibility(hook || wear && asking ? View.GONE : View.VISIBLE);
        String note = running ? "" : fork ? "Aberta no terminal do PC. Enviar cria uma cópia desta conversa."
            : session.optBoolean("external") ? "Histórico do PC. Enviar continua esta conversa." : "";
        chatNote.setText(note);
        chatNote.setVisibility(note.isEmpty() ? View.GONE : View.VISIBLE);
        chatInput.setHint(fork ? "Continuar em cópia…" : wear ? "Responder" : "Mensagem para " + agentName(session.optString("agent")));
        chatSend.setImageResource(u.drawable(fork ? "otg_fork" : "otg_send"));
        updateActivity();
        sendState();

        List<Item> items = new ArrayList<>();
        int base = detail.optInt("before", 0);
        if (base > 0) items.add(action("older:" + base, "Mensagens anteriores", GHOST, "otg_history",
            () -> { historyBefore = detail == null ? 0 : detail.optInt("before"); feedVersion = ""; stickEnd = true; loadDetail(true, null); }));
        if (historyBefore > 0) items.add(action("newest", "Voltar às mais recentes", GHOST, "otg_arrow_down",
            () -> { historyBefore = 0; feedVersion = ""; stickEnd = true; loadDetail(true, null); }));
        List<JSONObject> messages = Client.list(detail.optJSONArray("messages"));
        String lastRole = null; StringBuilder merged = null; int first = 0; long at = 0; int count = 0;
        for (int i = 0; i <= messages.size(); i++) {
            JSONObject message = i < messages.size() ? messages.get(i) : null;
            if (message != null && message.optBoolean("part") && merged != null && message.optString("role").equals(lastRole)) {
                merged.append(message.optString("text")); continue;
            }
            if (merged != null) {
                String role = lastRole, body = merged.toString();
                String time = at > 0 && !role.equals("tool") ? stamp(at, now) : "";
                items.add(new Item("m:" + (base + first), role + body.hashCode() + ":" + body.length() + ":" + time + ":" + epoch, () -> bubble(role, body, false, time)));
                count++;
            }
            if (message == null) break;
            lastRole = message.optString("role"); merged = new StringBuilder(message.optString("text")); first = i; at = message.optLong("at");
        }
        List<JSONObject> pending = new ArrayList<>();
        for (JSONObject entry : Client.list(detail.optJSONArray("pending"))) if (!answered.contains(entry.optString("id"))) pending.add(entry);
        String draft = detail.isNull("draft") ? "" : detail.optString("draft");
        if (count == 0 && optimistic == null && draft.isEmpty() && pending.isEmpty() && !running) {
            items.add(new Item("empty", hook ? "hook" : "new", () -> {
                TextView empty = u.text(hook ? "Esta conversa roda no terminal do PC. Pedidos de permissão e perguntas aparecem aqui."
                    : "Envie a primeira mensagem para começar.", MUTED, 14);
                empty.setGravity(Gravity.CENTER); empty.setPadding(dp(S4), dp(40), dp(S4), 0);
                return empty;
            }));
        }
        String outgoing = optimistic;
        if (outgoing != null) items.add(new Item("optimistic", outgoing.hashCode() + ":" + epoch, () -> bubble("user", outgoing, true, "")));
        if (!draft.isEmpty()) items.add(new Item("draft", "draft" + epoch, this::draftBubble));
        Client.Machine machine = selected;
        for (JSONObject entry : pending) items.add(new Item("p:" + entry.optString("id"), "p" + epoch, () -> pendingCard(machine, entry, "", null, cardWidth)));

        StringBuilder version = new StringBuilder();
        for (Item item : items) version.append(item.key).append('=').append(item.sig).append('\n');
        version.append(draft.hashCode()).append(draft.length());
        if (version.toString().equals(feedVersion)) return;
        boolean initial = feedVersion.isEmpty();
        feedVersion = version.toString();
        if (!stickEnd && !initial) unseen = true;
        reconcile(chatList, items);
        if (!draft.isEmpty() && draftText != null) draftText.setText(draft + " ▍");
        updateJump();
    }

    private boolean nearEnd() {
        return chatScroll == null || chatList.getHeight() - (chatScroll.getScrollY() + chatScroll.getHeight()) < dp(96);
    }

    private void scrollToEnd() {
        if (chatScroll != null) chatScroll.scrollTo(0, Math.max(0, chatList.getHeight() - chatScroll.getHeight()));
    }

    private void jumpToEnd() {
        stickEnd = true; unseen = false;
        int end = Math.max(0, chatList.getHeight() - chatScroll.getHeight());
        if (Ui.animations()) chatScroll.smoothScrollTo(0, end); else chatScroll.scrollTo(0, end);
        updateJump();
    }

    private void updateJump() {
        if (jump == null) return;
        boolean show = !sessionId.isEmpty() && !stickEnd && chatList.getHeight() > chatScroll.getHeight();
        if (show && unseen != jumpAccent) {
            jumpAccent = unseen;
            jump.setBackground(u.ripple(unseen ? ACCENT : SURFACE_2, unseen ? 0 : BORDER, 22));
            jump.setImageTintList(ColorStateList.valueOf(unseen ? ACCENT_INK : TEXT));
            jump.setContentDescription(unseen ? "Há mensagens novas. Ir para o fim" : "Ir para as mensagens mais recentes");
        }
        int wanted = show ? View.VISIBLE : View.GONE;
        if (jump.getVisibility() != wanted) jump.setVisibility(wanted);
    }

    private LinearLayout bubbleShell(boolean user) {
        LinearLayout bubble = u.column();
        bubble.setPadding(dp(S3), dp(S2), dp(S3), dp(S2));
        GradientDrawable shape = u.rounded(user ? USER : SURFACE, user ? 0 : BORDER, 16);
        float r = dp(16), small = dp(S1);
        shape.setCornerRadii(user ? new float[] { r, r, r, r, small, small, r, r } : new float[] { r, r, r, r, r, r, small, small });
        bubble.setBackground(shape);
        return bubble;
    }

    private View draftBubble() {
        LinearLayout wrap = u.column();
        wrap.setLayoutParams(Ui.fill(dp(S1), dp(S1)));
        LinearLayout bubble = bubbleShell(false);
        draftText = u.text("", TEXT, wear ? 14 : 15);
        draftText.setMaxWidth(bubbleMax - dp(S6));
        draftText.setLineSpacing(0, 1.15f);
        bubble.addView(draftText);
        wrap.addView(bubble, new LinearLayout.LayoutParams(-2, -2));
        return wrap;
    }

    private View bubble(String role, String body, boolean pendingSend, String time) {
        if (role.equals("tool")) {
            LinearLayout line = u.row();
            line.setLayoutParams(Ui.fill(dp(1), dp(1)));
            line.setGravity(Gravity.TOP);
            line.setMinimumHeight(dp(28));
            line.setPadding(dp(S1), dp(S1), dp(S1), dp(S1));
            ImageView glyph = u.icon("otg_tool", MUTED, 14);
            ((LinearLayout.LayoutParams) glyph.getLayoutParams()).topMargin = dp(2);
            line.addView(glyph);
            TextView text = u.mono(body, MUTED, 12);
            text.setMaxLines(1); text.setEllipsize(TextUtils.TruncateAt.END);
            text.setPadding(dp(6), 0, 0, 0);
            line.addView(text, Ui.weight());
            line.setOnClickListener(v -> text.setMaxLines(text.getMaxLines() == 1 ? 12 : 1));
            return line;
        }
        if (role.equals("system")) {
            TextView line = u.text(body, DANGER, 13);
            line.setPadding(dp(S3), dp(S2), dp(S3), dp(S2));
            line.setBackground(u.rounded(DANGER_BG, 0, RADIUS));
            line.setLayoutParams(Ui.fill(dp(S1), dp(S1)));
            return line;
        }
        boolean user = role.equals("user");
        LinearLayout wrap = u.column();
        wrap.setGravity(user ? Gravity.END : Gravity.START);
        wrap.setLayoutParams(Ui.fill(dp(S1), dp(S1)));
        LinearLayout bubble = bubbleShell(user);
        if (pendingSend) bubble.setAlpha(0.6f);
        if (user) bubble.addView(messageText(body, false));
        else {
            Matcher fence = FENCE.matcher(body);
            int at = 0; boolean code = false;
            while (true) {
                boolean found = fence.find();
                String part = body.substring(at, found ? fence.start() : body.length());
                if (!part.trim().isEmpty() || code) bubble.addView(code ? codeBlock(part) : messageText(part.replaceAll("^\\n+|\\n+$", ""), true));
                if (!found) break;
                at = fence.end(); code = !code;
            }
        }
        wrap.addView(bubble, new LinearLayout.LayoutParams(-2, -2));
        if (!time.isEmpty()) {
            TextView stamp = u.text(time, MUTED, 11);
            stamp.setPadding(dp(6), dp(2), dp(6), 0);
            wrap.addView(stamp, new LinearLayout.LayoutParams(-2, -2));
        }
        return wrap;
    }

    private TextView messageText(String body, boolean rich) {
        TextView view = u.text("", TEXT, wear ? 14 : 15);
        view.setMaxWidth(bubbleMax - dp(S6));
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

    private View codeBlock(String code) {
        TextView view = u.mono(code.replaceAll("\\n+$", ""), TEXT, wear ? 12 : 13);
        view.setMaxWidth(bubbleMax - dp(S6));
        view.setTextIsSelectable(!wear);
        view.setPadding(dp(10), dp(S2), dp(10), dp(S2));
        view.setBackground(u.rounded(BG, BORDER, 10));
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-2, -2);
        params.setMargins(0, dp(6), 0, dp(6));
        view.setLayoutParams(params);
        return view;
    }

    private void sendChat() {
        JSONObject session = detail == null ? null : detail.optJSONObject("session");
        String text = chatInput.getText().toString().trim();
        if (session == null || text.isEmpty() || sending || detail.optBoolean("running")) return;
        boolean external = session.optBoolean("external"), fork = forkMode(session);
        Client.Machine machine = selected;
        String id = sessionId;
        Runnable go = () -> {
            sending = true; optimistic = text; stickEnd = true;
            chatInput.setText(""); unsent.remove(id);
            render();
            JSONObject body = external
                ? Client.json("session", id, "text", text, "closedOnPc", true, "fork", fork)
                : Client.json("session", id, "text", text);
            run(() -> client.post(machine, external ? "/v1/resume" : "/v1/message", body), result -> {
                sending = false;
                haptic();
                JSONObject created = result.optJSONObject("session");
                if (external && created != null) { optimistic = null; openSession(machine, created.optString("id"), null); return; }
                if (!id.equals(sessionId)) return;
                try { if (detail != null) detail.put("running", true); } catch (Exception ignored) {}
                optimistic = null; feedVersion = "";
                render();
                loadDetail(false, null);
            }, failure -> {
                sending = false; optimistic = null;
                if (id.equals(sessionId)) { chatInput.setText(text); chatInput.setSelection(text.length()); }
                feedVersion = "";
                render();
                error(failure);
            });
        };
        if (external && !fork && "atividade desconhecida".equals(session.optString("status"))) {
            confirm("Continuar conversa", "Confirme que nenhum turno está em execução na IDE.", go);
        } else go.run();
    }

    private void back() {
        if (chatInput != null) hideKeyboard(chatInput);
        sessionId = ""; detail = null; selected = null; detailLoading = false; optimistic = null; sending = false;
        render(); refresh();
    }

    @Override public void onBackPressed() {
        if (!sessionId.isEmpty()) back();
        else if (navMachine != null) goHome();
        else super.onBackPressed();
    }

    private void openSession(Client.Machine machine, String id, Consumer<JSONObject> after) {
        if (shell == null) return;
        historyBefore = 0; selected = machine; sessionId = id; detail = null; detailLoading = false;
        optimistic = null; sending = false; feedVersion = ""; stickEnd = true; unseen = false; draftText = null;
        chatList.removeAllViews();
        chatInput.setText(unsent.getOrDefault(id, ""));
        chatInput.setSelection(chatInput.getText().length());
        loadDetail(true, after);
        render();
    }

    private void loadDetail(boolean showError, Consumer<JSONObject> after) {
        if (detailLoading || selected == null || sessionId.isEmpty()) return;
        String requested = sessionId;
        Client.Machine machine = selected;
        detailLoading = true;
        String path = "/v1/sessions/" + requested + (historyBefore == 0 ? "" : "/before/" + historyBefore);
        run(() -> client.get(machine, path), result -> {
            if (!requested.equals(sessionId) || selected != machine) return;
            detailLoading = false;
            errors.remove(machine.id);
            remember(machine, result);
            detail = result;
            render();
            if (after != null) after.accept(result);
        }, failure -> {
            if (!requested.equals(sessionId) || selected != machine) return;
            detailLoading = false;
            errors.put(machine.id, reason(failure, "Sem conexão"));
            render();
            if (showError) error(failure);
        });
    }

    @Override public boolean dispatchTouchEvent(MotionEvent event) {
        // On the PC screen a horizontal swipe over the list switches between Claude, Codex and Antigravity.
        if (event.getActionMasked() == MotionEvent.ACTION_DOWN) {
            touchX = event.getX(); touchY = event.getY();
        } else if (wear && unlocked && shell != null && event.getActionMasked() == MotionEvent.ACTION_UP && (!sessionId.isEmpty() || navMachine != null)
            && event.getX() - touchX > dp(64) && Math.abs(event.getX() - touchX) > 2 * Math.abs(event.getY() - touchY)) {
            MotionEvent cancel = MotionEvent.obtain(event);
            cancel.setAction(MotionEvent.ACTION_CANCEL);
            super.dispatchTouchEvent(cancel); cancel.recycle();
            onBackPressed();
            return true;
        } else if (unlocked && !wear && shell != null && navMachine != null && event.getActionMasked() == MotionEvent.ACTION_UP
            && (wide ? touchX < listPane.getRight() : sessionId.isEmpty()) && !(getCurrentFocus() instanceof EditText)) {
            float dx = event.getX() - touchX, dy = event.getY() - touchY;
            if (Math.abs(dx) > dp(72) && Math.abs(dx) > 2.5f * Math.abs(dy)) {
                int index = ideTabs.indexOf(ide) + (dx < 0 ? 1 : -1);
                if (index >= 0 && index < ideTabs.size()) {
                    MotionEvent cancel = MotionEvent.obtain(event);
                    cancel.setAction(MotionEvent.ACTION_CANCEL);
                    super.dispatchTouchEvent(cancel); cancel.recycle();
                    ide = ideTabs.get(index); render(); return true;
                }
            }
        }
        return super.dispatchTouchEvent(event);
    }

    // ---------- Menu, account and pairing ----------

    private static final class Entry {
        final String icon, label; final Runnable action; final boolean danger;
        Entry(String icon, String label, Runnable action, boolean danger) { this.icon = icon; this.label = label; this.action = action; this.danger = danger; }
        static Entry title(String label) { return new Entry(null, label, null, false); }
        static Entry of(String icon, String label, Runnable action) { return new Entry(icon, label, action, false); }
    }

    private void menu(String title, List<Entry> entries) {
        LinearLayout box = u.column();
        box.setPadding(dp(S2), dp(S2), dp(S2), dp(S2));
        AlertDialog[] dialog = new AlertDialog[1];
        for (Entry entry : entries) {
            if (entry.action == null) {
                TextView label = u.strong(entry.label.toUpperCase(new Locale("pt", "BR")), MUTED, 11);
                label.setLetterSpacing(0.06f);
                label.setPadding(dp(S3), dp(S3), dp(S3), dp(S1));
                box.addView(label);
                continue;
            }
            LinearLayout row = u.row();
            row.setMinimumHeight(dp(TOUCH));
            row.setPadding(dp(S3), dp(S1), dp(S3), dp(S1));
            row.setBackground(u.ripple(Color.TRANSPARENT, 0, RADIUS));
            row.addView(u.icon(entry.icon, entry.danger ? DANGER : MUTED, 20));
            TextView label = u.text(entry.label, entry.danger ? DANGER : TEXT, wear ? 14 : 15);
            label.setPadding(dp(S3), 0, 0, 0);
            row.addView(label, Ui.weight());
            row.setOnClickListener(v -> { dialog[0].dismiss(); entry.action.run(); });
            box.addView(row, new LinearLayout.LayoutParams(-1, -2));
        }
        AlertDialog.Builder builder = new AlertDialog.Builder(this).setView(wrap(box));
        if (title != null) builder.setTitle(title);
        dialog[0] = show(builder);
    }

    private void moreMenu() {
        List<Entry> entries = new ArrayList<>();
        entries.add(Entry.title("Ações"));
        entries.add(Entry.of("otg_mic", "Comando de voz", () -> speak(this::interpret)));
        if (!machines.isEmpty()) entries.add(Entry.of("otg_search", "Buscar sessões", this::searchDialog));
        entries.add(Entry.of("otg_bell", SessionAlerts.enabled(this) ? "Desativar notificações" : "Ativar notificações", this::toggleAlerts));
        entries.add(Entry.title("PCs"));
        entries.add(Entry.of("otg_plus", "Parear por código", this::pairDialog));
        if (!machines.isEmpty()) {
            entries.add(Entry.of("otg_settings", "Integrações e aprovações", () -> {
                if (navMachine != null) settings(navMachine); else choose("Escolher PC", machines, m -> m.name, this::settings);
            }));
            entries.add(Entry.of("otg_monitor", "Gerenciar PCs", this::manage));
        }
        if (client.bridgeAvailable()) {
            if (wear) entries.add(Entry.of("otg_monitor", "Usar celular pareado", this::useCompanion));
            else entries.add(Entry.of("otg_clock", Client.phoneSharing(this) ? "Desconectar relógio" : "Permitir relógio pareado", this::toggleWatch));
        }
        entries.add(Entry.title("Conta"));
        entries.add(Entry.of("otg_log_in", client.hasLogin() ? "Renovar login" : "Entrar com a senha do site", this::loginDialog));
        if (client.hasLogin()) entries.add(new Entry("otg_log_out", "Sair da conta", () -> confirm("Sair da conta?",
            "Os PCs desta conta somem deste aparelho até você entrar de novo. PCs pareados por código continuam.", this::logout), true));
        menu(null, entries);
    }

    private void toggleWatch() {
        boolean enabled = Client.phoneSharing(this);
        confirm(enabled ? "Desconectar relógio?" : "Permitir relógio pareado?",
            enabled ? "O relógio deixará de usar a conexão deste celular." : "O relógio poderá operar os PCs pareados neste celular.",
            () -> { Client.phoneSharing(this, !enabled); render(); });
    }

    private void toggleAlerts() {
        if (SessionAlerts.enabled(this)) { SessionAlerts.enable(this, false); notifyUser("Notificações desativadas"); return; }
        if (android.os.Build.VERSION.SDK_INT >= 33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[] { android.Manifest.permission.POST_NOTIFICATIONS }, 84); return;
        }
        SessionAlerts.enable(this, true);
        notifyUser("Notificações ativadas");
    }

    @Override public void onRequestPermissionsResult(int request, String[] permissions, int[] grants) {
        super.onRequestPermissionsResult(request, permissions, grants);
        if (request == 84 && grants.length > 0 && grants[0] == PackageManager.PERMISSION_GRANTED) { SessionAlerts.enable(this, true); notifyUser("Notificações ativadas"); }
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

    private void loginDialog() {
        LinearLayout form = form();
        TextView address = u.text(client.loginServer(), MUTED, 13);
        address.setPadding(0, 0, 0, dp(S1));
        form.addView(address);
        EditText server = field(form, "Servidor HTTPS", client.loginServer(), false);
        server.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        server.setVisibility(View.GONE);
        View change = u.button("Trocar servidor", GHOST, null, () -> {});
        change.setOnClickListener(v -> { server.setVisibility(View.VISIBLE); address.setVisibility(View.GONE); change.setVisibility(View.GONE); });
        EditText password = field(form, "Senha do site", "", false);
        password.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        password.setSingleLine(true);
        form.addView(change, Ui.fill(dp(S1), 0));
        AlertDialog dialog = show(new AlertDialog.Builder(this).setTitle("Entrar no OTG").setView(wrap(form))
            .setNegativeButton("Cancelar", null).setPositiveButton("Entrar", null));
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            String value = text(password), target = text(server);
            if (value.isEmpty()) { password.setError("Digite a senha do site."); return; }
            v.setEnabled(false);
            run(() -> client.login(target, value), list -> {
                password.setText(""); dialog.dismiss(); reloadMachines(list);
            }, failure -> {
                v.setEnabled(true);
                password.setError(reason(failure, "Não foi possível acessar o servidor."));
            });
        });
    }

    private void reloadMachines(List<Client.Machine> list) {
        inventories.clear(); errors.clear(); syncedAt.clear();
        machines.clear(); machines.addAll(list);
        navMachine = null; selected = null; sessionId = ""; detail = null;
        render(); refresh();
    }

    private void logout() {
        run(() -> { client.logout(); return client.machines(); }, this::reloadMachines, failure -> {
            reloadMachines(client.machines()); error(failure);
        });
    }

    private void pairDialog() {
        LinearLayout form = form();
        EditText link = field(form, "Link de pareamento", "", false);
        if (wear) link.setVisibility(View.GONE);
        EditText remote = field(form, "Endereço HTTPS da VPS", "", false);
        EditText hostId = field(form, "ID do PC, ex. casa", "", false);
        EditText code = field(form, "Código de 12 caracteres", "", false);
        show(new AlertDialog.Builder(this).setTitle("Adicionar PC").setView(wrap(form))
            .setNegativeButton("Cancelar", null).setPositiveButton("Parear", (d, w) -> {
                String pasted = text(link).trim();
                pair(pasted.isEmpty() ? Client.link(text(remote).trim(), text(hostId).trim(), text(code).trim()) : Uri.parse(pasted));
            }));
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

    private void forgetLocally(Client.Machine machine) {
        client.forget(machine); machines.remove(machine); inventories.remove(machine.id); errors.remove(machine.id);
        if (machine == selected) back(); else render();
    }

    private void manage() {
        choose("Gerenciar PCs", machines, host -> host.name, machine -> {
            if (machine.account) {
                confirm("Sair da conta?", machine.remote, this::logout); return;
            }
            if (machine.viaPhone) {
                confirm("Remover " + machine.name + " deste aparelho?", "O cadastro no celular será preservado.", () -> forgetLocally(machine));
                return;
            }
            confirm("Revogar pareamento de " + machine.name + "?", "Este dispositivo perderá o acesso.",
                () -> run(() -> client.post(machine, "/v1/revoke", Client.json()), result -> forgetLocally(machine), this::error));
        }, false);
    }

    private void searchDialog() {
        LinearLayout form = form();
        EditText query = field(form, "Título, projeto, agente ou estado", search, false);
        query.setSingleLine(true);
        show(new AlertDialog.Builder(this).setTitle("Buscar sessões").setView(wrap(form)).setNegativeButton("Limpar", (d, w) -> { search = ""; render(); })
            .setPositiveButton("Buscar", (d, w) -> { search = text(query).trim(); if (listScroll != null) listScroll.scrollTo(0, 0); render(); }));
        focus(query);
    }

    private void chooseProject(Client.Machine machine, JSONObject project) {
        String key = projectKey(machine, project);
        List<Entry> entries = new ArrayList<>();
        entries.add(Entry.title("Sessões"));
        entries.add(Entry.of("otg_message", "Ver sessões", () -> showProject(machine, project)));
        for (String agent : ideTabs) entries.add(Entry.of("otg_plus", "Nova sessão · " + agentName(agent), () -> start(machine, project, agent, "")));
        entries.add(Entry.title("GitHub"));
        entries.add(Entry.of("otg_issue", "Issues", () -> issues(machine, project, false, "", "")));
        entries.add(Entry.of("otg_plus", "Nova issue", () -> createIssue(machine, project, "")));
        entries.add(Entry.title("Preferências"));
        entries.add(Entry.of("otg_check", favorites.contains(key) ? "Remover dos favoritos" : "Adicionar aos favoritos", () -> {
            if (!favorites.add(key)) favorites.remove(key);
            getPreferences(MODE_PRIVATE).edit().putStringSet("favorites", new HashSet<>(favorites)).apply();
            render();
        }));
        entries.add(Entry.of("otg_settings", "Sessões por vez", () -> choose("Sessões por vez", List.of(3, 5, 10), String::valueOf, n -> {
            getPreferences(MODE_PRIVATE).edit().putInt("limit/" + key, n).apply();
            for (String tab : ideTabs) shown.remove(key + "/" + tab);
            render();
        }, false)));
        menu(project.optString("name"), entries);
    }

    private void settings(Client.Machine m) {
        JSONObject cfg = inventory(m).optJSONObject("settings");
        if (cfg == null) { notifyUser("Aguarde a conexão com o PC."); return; }
        List<String> keys = List.of("geminiKey", "openaiKey", "claudeKey", "githubToken", "voiceKind", "voiceModel", "codexPolicy");
        List<String> names = List.of("Chave Gemini", "Chave OpenAI", "Chave Claude", "Token GitHub", "IA de voz", "Modelo de voz", "Aprovação do Codex");
        choose("Integrações · " + m.name, keys, k -> names.get(keys.indexOf(k)) +
            (cfg.has(k) && !cfg.isNull(k) ? " · " + cfg.optString(k) : cfg.optString("configured").contains(k) ? " · configurada" : ""), k -> {
            Consumer<String> save = v -> post(m, "/v1/settings", Client.json("key", k, "value", v), ignored -> { notifyUser("Salvo no PC"); refresh(); });
            if (k.equals("voiceKind") || k.equals("codexPolicy")) {
                choose(names.get(keys.indexOf(k)), k.equals("voiceKind") ? List.of("gemini", "openai") : List.of("review", "default"), v -> v, save, false);
            } else {
                LinearLayout form = form();
                EditText value = field(form, names.get(keys.indexOf(k)), k.equals("voiceModel") && !cfg.isNull(k) ? cfg.optString(k) : "", false);
                if (!k.equals("voiceModel")) value.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
                show(new AlertDialog.Builder(this).setTitle(names.get(keys.indexOf(k))).setView(wrap(form)).setNegativeButton("Cancelar", null)
                    .setPositiveButton("Salvar no PC", (d, w) -> save.accept(text(value))));
            }
        }, false);
    }

    // ---------- GitHub: one account board, issues per project ----------

    /** GitHub calls can take seconds and fail with actionable text: show progress, then the server's own message. */
    private void gh(Client.Machine m, JSONObject body, Consumer<JSONObject> success) {
        LinearLayout box = u.row();
        box.setPadding(dp(S6), dp(S6), dp(S6), dp(S6));
        box.addView(u.spinner(ACCENT, 20));
        TextView label = u.text("Consultando o GitHub…", TEXT, 15);
        label.setPadding(dp(S4), 0, 0, 0);
        box.addView(label);
        AlertDialog wait = show(new AlertDialog.Builder(this).setView(box));
        // Boards belong to the GitHub account, not to one PC: when the chosen PC cannot serve them, another paired PC answers.
        List<Client.Machine> order = new ArrayList<>();
        if (!body.has("project")) {
            if (boardMachine != null && machines.contains(boardMachine)) order.add(boardMachine);
            if (!order.contains(m)) order.add(m);
            for (Client.Machine other : machines) if (!order.contains(other)) order.add(other);
        } else order.add(m);
        run(() -> {
            Exception first = null;
            for (Client.Machine pc : order) {
                try {
                    JSONObject result = client.post(pc, "/v1/github", body);
                    if (!body.has("project")) boardMachine = pc;
                    return result;
                } catch (Exception error) { if (first == null) first = error; }
            }
            throw first;
        }, result -> { wait.dismiss(); haptic(); success.accept(result); },
            failure -> { wait.dismiss(); message("GitHub", reason(failure, "Não foi possível conectar ao PC.")); });
    }

    private void message(String title, String body) {
        TextView text = u.text(body, TEXT, wear ? 14 : 15);
        text.setTextIsSelectable(true);
        text.setLineSpacing(0, 1.15f);
        text.setPadding(dp(S6), dp(S2), dp(S6), dp(S2));
        show(new AlertDialog.Builder(this).setTitle(title).setView(wrap(text)).setPositiveButton("Fechar", null));
    }

    private static JSONObject boardCall(String action, JSONObject board) {
        JSONObject body = Client.json("action", action, "board", board.optInt("number"));
        try { if (board.opt("owner") instanceof String && !board.optString("owner").isEmpty()) body.put("owner", board.optString("owner")); } catch (Exception ignored) {}
        return body;
    }

    private void pickBoard(Client.Machine m, Consumer<JSONObject> pick) {
        gh(m, Client.json("action", "boards"), result -> {
            List<JSONObject> boards = Client.list(result.optJSONArray("items"));
            if (boards.isEmpty()) { message("Quadro GitHub", "A conta do GitHub deste PC não tem nenhum quadro (Project) aberto."); return; }
            choose("Escolher quadro", boards, b -> b.optString("title") + (b.opt("owner") instanceof String ? " · " + b.optString("owner") : ""), pick);
        });
    }

    private void openBoard(Client.Machine m) { pickBoard(m, board -> showBoard(m, board)); }

    private void showBoard(Client.Machine m, JSONObject board) {
        gh(m, boardCall("cards", board), cards -> {
            List<JSONObject> items = Client.list(cards.optJSONArray("items"));
            Map<String, List<JSONObject>> columns = new LinkedHashMap<>();
            for (JSONObject status : Client.list(cards.optJSONArray("statuses"))) columns.put(status.optString("name"), new ArrayList<>());
            for (JSONObject item : items) {
                String status = item.optString("status");
                columns.computeIfAbsent(status.isEmpty() ? "Sem status" : status, name -> new ArrayList<>()).add(item);
            }
            AlertDialog[] dialog = new AlertDialog[1];
            LinearLayout box = u.column();
            box.setPadding(dp(S4), dp(S2), dp(S4), dp(S2));
            box.addView(u.button("Novo card", TONAL, "otg_plus", () -> { dialog[0].dismiss(); draftCard(m, board, ""); }), Ui.fill(0, dp(S1)));
            if (items.isEmpty()) box.addView(u.text("Este quadro ainda não tem cards.", MUTED, 14), Ui.fill(dp(S3), dp(S3)));
            for (Map.Entry<String, List<JSONObject>> column : columns.entrySet()) {
                if (column.getValue().isEmpty()) continue;
                TextView head = u.strong(column.getKey().toUpperCase(new Locale("pt", "BR")) + " · " + column.getValue().size(), MUTED, 12);
                head.setLetterSpacing(0.06f);
                head.setPadding(dp(S1), dp(S4), 0, dp(S1));
                box.addView(head);
                for (JSONObject item : column.getValue()) {
                    LinearLayout row = u.column();
                    row.setMinimumHeight(dp(TOUCH));
                    row.setGravity(Gravity.CENTER_VERTICAL);
                    row.setPadding(dp(S3), dp(S2), dp(S3), dp(S2));
                    row.setBackground(u.ripple(SURFACE_2, BORDER, RADIUS));
                    row.addView(u.text(item.optString("title", "Sem título"), TEXT, wear ? 14 : 15));
                    String origin = cardOrigin(item);
                    if (!origin.isEmpty()) row.addView(u.line(origin, MUTED, 12));
                    row.setOnClickListener(v -> { dialog[0].dismiss(); cardActions(m, board, cards, item); });
                    box.addView(row, Ui.fill(dp(S1), dp(S1)));
                }
            }
            dialog[0] = show(new AlertDialog.Builder(this).setTitle(board.optString("title", "Quadro GitHub")).setView(wrap(box)).setPositiveButton("Fechar", null));
        });
    }

    private static String cardOrigin(JSONObject item) {
        JSONObject content = item.optJSONObject("content");
        if (content == null) return "";
        if ("DraftIssue".equals(content.optString("type"))) return "Rascunho";
        String repo = content.optString("repository");
        return repo.isEmpty() ? "" : repo + (content.has("number") ? " #" + content.optInt("number") : "");
    }

    private void cardActions(Client.Machine m, JSONObject board, JSONObject cards, JSONObject item) {
        List<Entry> entries = new ArrayList<>();
        entries.add(Entry.of("otg_plus", "Iniciar sessão com este card", () -> taskSession(m, null, item, "")));
        entries.add(Entry.of("otg_kanban", "Mover card", () -> moveCard(m, board, cards, item, "")));
        entries.add(Entry.of("otg_back", "Voltar ao quadro", () -> showBoard(m, board)));
        menu(item.optString("title", "Card"), entries);
    }

    private void moveCard(Client.Machine m, JSONObject board, JSONObject cards, JSONObject item, String wanted) {
        List<JSONObject> statuses = Client.list(cards.optJSONArray("statuses"));
        if (!wanted.isEmpty()) statuses.removeIf(option -> !matches(option.optString("name"), wanted));
        if (statuses.isEmpty()) { message("Mover card", "Este quadro não tem uma coluna Status compatível."); return; }
        choose("Mover para", statuses, option -> option.optString("name"), option -> {
            JSONObject body = boardCall("move", board);
            try { body.put("item", item.optString("id")); body.put("status", option.optString("id")); } catch (Exception ignored) {}
            gh(m, body, done -> { notifyUser("Card movido para " + option.optString("name")); showBoard(m, board); });
        }, false);
    }

    private void draftCard(Client.Machine m, JSONObject board, String draft) {
        compose("Novo card", board.optString("title"), draft, "Criar", title -> {
            if (title.trim().isEmpty()) { notifyUser("Escreva o título do card."); return; }
            JSONObject body = boardCall("draft", board);
            try { body.put("title", title.trim()); } catch (Exception ignored) {}
            gh(m, body, done -> { notifyUser("Card criado"); showBoard(m, board); });
        });
    }

    /** Starts a local session from an issue or card. Board cards have no project, so the matching one is found by repository. */
    private void taskSession(Client.Machine m, JSONObject project, JSONObject item, String agent) {
        JSONObject content = item.optJSONObject("content");
        String url = content == null ? item.optString("url") : content.optString("url");
        String prompt = (item.optString("title") + " " + url).trim();
        Consumer<JSONObject> launch = p -> {
            if (!agent.isEmpty()) start(m, p, agent, prompt);
            else choose("Iniciar sessão com", ideTabs, OtgActivity::agentName, picked -> start(m, p, picked, prompt), false);
        };
        if (project != null) { launch.accept(project); return; }
        List<JSONObject> projects = Client.list(inventory(m).optJSONArray("projects"));
        String repo = content == null ? "" : content.optString("repository");
        List<JSONObject> matching = new ArrayList<>();
        if (!repo.isEmpty()) for (JSONObject candidate : projects) {
            JSONArray repos = candidate.optJSONArray("repos");
            if (repos != null) for (int i = 0; i < repos.length(); i++) if (repo.equalsIgnoreCase(repos.optString(i))) { matching.add(candidate); break; }
        }
        choose("Em qual projeto?", matching.isEmpty() ? projects : matching, p -> p.optString("name"), launch);
    }

    private void createIssue(Client.Machine m, JSONObject p, String draft) {
        List<String> repos = new ArrayList<>();
        JSONArray known = p.optJSONArray("repos");
        if (known != null) for (int i = 0; i < known.length(); i++) repos.add(known.optString(i));
        Consumer<String> write = repo -> compose("Nova issue", repo.isEmpty() ? p.optString("name") : repo, draft, "Criar", title -> {
            if (title.trim().isEmpty()) { notifyUser("Escreva o título da issue."); return; }
            JSONObject body = Client.json("action", "create", "project", p.optString("id"), "title", title.trim());
            try { if (!repo.isEmpty()) body.put("repo", repo); } catch (Exception ignored) {}
            gh(m, body, result -> notifyUser("Issue criada"));
        });
        // A project folder may hold several repositories: the user says which one receives the issue.
        if (repos.size() > 1) choose("Em qual repositório?", repos, repo -> repo, write, false);
        else write.accept(repos.isEmpty() ? "" : repos.get(0));
    }

    private void renameIssue(Client.Machine m, JSONObject p, JSONObject issue, String draft) {
        compose("Título da issue", "#" + issue.optInt("number") + (issue.optString("repo").isEmpty() ? "" : " · " + issue.optString("repo")),
            draft.isEmpty() ? issue.optString("title") : draft, "Salvar", title -> {
                if (title.trim().isEmpty()) { notifyUser("Escreva o título da issue."); return; }
                JSONObject body = Client.json("action", "update", "project", p.optString("id"), "title", title.trim(), "number", issue.optInt("number"));
                try { if (!issue.optString("repo").isEmpty()) body.put("repo", issue.optString("repo")); } catch (Exception ignored) {}
                gh(m, body, result -> notifyUser("Issue atualizada"));
            });
    }

    private void issues(Client.Machine m, JSONObject p, boolean editing, String draft, String number) {
        gh(m, Client.json("action", "issues", "project", p.optString("id")), result -> {
            List<JSONObject> rows = Client.list(result.optJSONArray("items"));
            if (number.matches("#?[0-9]+")) rows.removeIf(i -> !number.replace("#", "").equals(i.optString("number")));
            JSONArray repos = result.optJSONArray("repos");
            boolean several = repos != null && repos.length() > 1;
            if (rows.isEmpty()) { message("Issues · " + p.optString("name"), "Nenhuma issue aberta" + (several ? " nos repositórios deste projeto." : " neste repositório.")); return; }
            choose("Issues · " + p.optString("name"), rows, i -> (several ? shortRepo(i.optString("repo")) + " " : "") + "#" + i.optString("number") + " " + i.optString("title"), i -> {
                if (editing) { renameIssue(m, p, i, draft); return; }
                List<Entry> entries = new ArrayList<>();
                entries.add(Entry.of("otg_plus", "Iniciar sessão com esta issue", () -> taskSession(m, p, i, "")));
                entries.add(Entry.of("otg_pencil", "Editar título", () -> renameIssue(m, p, i, "")));
                menu("#" + i.optString("number") + " " + i.optString("title"), entries);
            }, editing);
        });
    }

    private static String shortRepo(String repo) { return repo.contains("/") ? repo.substring(repo.indexOf('/') + 1) : repo; }

    /** Voice commands that target an issue or a board card. */
    private void taskCommand(Client.Machine m, JSONObject p, String action, String target, String draft, String agent) {
        Consumer<List<JSONObject>> launch = rows -> {
            rows.removeIf(i -> !matches(i.optString("title"), target) && (target.isEmpty() || !target.replace("#", "").equals(i.optString("number"))));
            choose("Escolher tarefa", rows, i -> i.optString("title"), i -> taskSession(m, p, i, agent));
        };
        if (action.equals("issue_start")) {
            gh(m, Client.json("action", "issues", "project", p.optString("id")), r -> launch.accept(Client.list(r.optJSONArray("items"))));
            return;
        }
        pickBoard(m, board -> gh(m, boardCall("cards", board), cards -> {
            List<JSONObject> rows = Client.list(cards.optJSONArray("items"));
            if (action.equals("card_start")) { launch.accept(rows); return; }
            rows.removeIf(i -> !matches(i.optString("title"), target));
            choose("Mover card", rows, i -> i.optString("title"), i -> moveCard(m, board, cards, i, draft));
        }));
    }

    // ---------- Sessions ----------

    private static String projectKey(Client.Machine machine, JSONObject project) {
        return machine.id + "/" + project.optString("id");
    }

    private void showProject(Client.Machine machine, JSONObject project) {
        String key = projectKey(machine, project);
        search = ""; toggled.put(key, true);
        boolean here = false;
        String other = null;
        for (JSONObject session : Client.list(inventory(machine).optJSONArray("sessions"))) {
            if (!project.optString("id").equals(session.optString("project"))) continue;
            if (ide.equals(session.optString("agent"))) here = true;
            else if (other == null && ideTabs.contains(session.optString("agent"))) other = session.optString("agent");
        }
        if (!here && other != null) ide = other;
        if (!sessionId.isEmpty() && !wide) { sessionId = ""; detail = null; selected = null; }
        navMachine = machine;
        render();
        View header = keyed(listBox, "proj:" + key);
        if (header != null) listScroll.post(() -> listScroll.scrollTo(0, Math.max(0, header.getTop() - dp(S2))));
        else notifyUser("Este projeto ainda não tem sessões.");
    }

    private void start(Client.Machine machine, JSONObject project, String agent, String draft) {
        compose("Nova sessão", machine.name + " · " + project.optString("name") + " · " + agentName(agent), draft, "Iniciar",
            input -> post(machine, "/v1/start", Client.json("project", project.optString("id"), "agent", agent, "text", input), result -> opened(machine, result)));
    }

    private void opened(Client.Machine machine, JSONObject result) {
        JSONObject session = result.optJSONObject("session");
        if (session == null) { refresh(); return; }
        if (ideTabs.contains(session.optString("agent"))) ide = session.optString("agent");
        if (navMachine == null || wide) navMachine = machine;
        openSession(machine, session.optString("id"), null);
        refresh();
    }

    private void composeMessage(Client.Machine machine, JSONObject session, String draft) {
        if (chatInput != null && session.optString("id").equals(sessionId)) {
            chatInput.setText(draft); chatInput.setSelection(draft.length()); chatInput.requestFocus();
            return;
        }
        compose("Mensagem", machine.name + " · " + session.optString("title"), draft, "Enviar", input -> {
            if (input.trim().isEmpty()) { notifyUser("Escreva uma mensagem."); return; }
            if (session.optBoolean("external")) {
                Runnable send = () -> post(machine, "/v1/resume", Client.json("session", session.optString("id"), "text", input, "closedOnPc", true),
                    result -> opened(machine, result));
                if ("atividade desconhecida".equals(session.optString("status"))) confirm("Continuar conversa", "Confirme que nenhum turno está em execução na IDE.", send);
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
            post(machine, "/v1/resume", Client.json("session", session.optString("id"), "closedOnPc", uncertain), result -> opened(machine, result)));
    }

    private void interrupt(Client.Machine machine, JSONObject session) {
        confirm("Interromper execução?", machine.name + " · " + session.optString("title"),
            () -> post(machine, "/v1/interrupt", Client.json("session", session.optString("id")), result -> loadDetail(false, null)));
    }

    // ---------- Voice ----------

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
            if (shell == null) buildShell();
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
        else if (navMachine != null) submit.accept(navMachine);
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
            // Pending requests live at the top of the home screen.
            navMachine = null; search = "";
            if (!sessionId.isEmpty()) back(); else render();
            if (listScroll != null) listScroll.scrollTo(0, 0);
            return;
        }
        List<Client.Machine> candidates = new ArrayList<>();
        for (Client.Machine machine : machines) if (matches(machine.id, machineName) || matches(machine.name, machineName)) candidates.add(machine);
        if (candidates.isEmpty()) { notifyUser("PC não encontrado."); return; }
        if (action.equals("open_project") || action.equals("start") || action.startsWith("issue_") || action.startsWith("card_")) {
            if (action.equals("card_create")) {
                choose("Escolher PC", candidates, m -> m.name, m -> pickBoard(m, board -> draftCard(m, board, draft)));
                return;
            }
            List<Target> projects = new ArrayList<>();
            for (Client.Machine machine : candidates) for (JSONObject project : Client.list(inventory(machine).optJSONArray("projects"))) {
                if (matches(project.optString("name"), projectName) || matches(project.optString("id"), projectName)) projects.add(new Target(machine, project));
            }
            choose("Escolher projeto", projects, p -> p.machine.name + " · " + p.item.optString("name"), chosen -> {
                if (action.equals("open_project")) showProject(chosen.machine, chosen.item);
                else if (List.of("issue_start", "card_start", "card_move").contains(action)) taskCommand(chosen.machine, chosen.item, action, sessionName, draft, agentName);
                else if (action.equals("issue_create")) createIssue(chosen.machine, chosen.item, draft);
                else if (action.equals("issue_update")) issues(chosen.machine, chosen.item, true, draft, sessionName);
                else if (!agentName.isEmpty()) start(chosen.machine, chosen.item, agentName, draft);
                else choose("Agente", ideTabs, OtgActivity::agentName, value -> start(chosen.machine, chosen.item, value, draft), false);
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
                case "decision":
                    // The request is answered on its card in the conversation, so nothing is decided by voice alone.
                    openSession(machine, session.optString("id"), null);
                    notifyUser(draft.isEmpty() ? "Responda no cartão da conversa." : "Você disse: “" + draft + "”. Confirme no cartão da conversa.");
                    break;
                default: notifyUser("Comando não identificado.");
            }
        });
    }

    // ---------- Dialogs ----------

    private AlertDialog show(AlertDialog.Builder builder) {
        AlertDialog dialog = builder.create();
        dialog.show();
        if (dialog.getWindow() != null) dialog.getWindow().setBackgroundDrawable(new InsetDrawable(u.rounded(SURFACE, BORDER, 20), dp(wear ? S1 : S4)));
        for (int which : new int[] { AlertDialog.BUTTON_POSITIVE, AlertDialog.BUTTON_NEGATIVE, AlertDialog.BUTTON_NEUTRAL }) {
            android.widget.Button button = dialog.getButton(which);
            if (button == null) continue;
            button.setAllCaps(false);
            button.setTextColor(which == AlertDialog.BUTTON_POSITIVE ? ACCENT : MUTED);
        }
        return dialog;
    }

    private <T> void choose(String title, List<T> values, Function<T, String> name, Consumer<T> action) { choose(title, values, name, action, true); }

    /** Picker. With {@code direct}, a single candidate is used without asking. */
    private <T> void choose(String title, List<T> values, Function<T, String> name, Consumer<T> action, boolean direct) {
        if (values.isEmpty()) { notifyUser("Nenhum resultado disponível."); return; }
        if (direct && values.size() == 1) { action.accept(values.get(0)); return; }
        List<Entry> entries = new ArrayList<>();
        for (T value : values) entries.add(Entry.of("otg_chevron_right", name.apply(value), () -> action.accept(value)));
        menu(title, entries);
    }

    private void confirm(String title, String message, Runnable action) {
        show(new AlertDialog.Builder(this).setTitle(title).setMessage(message).setNegativeButton("Cancelar", null)
            .setPositiveButton("Confirmar", (d, w) -> action.run()));
    }

    private void compose(String title, String destination, String draft, String action, Consumer<String> send) {
        LinearLayout form = form();
        if (!destination.isEmpty()) {
            TextView where = u.text(destination, MUTED, 13);
            where.setPadding(0, 0, 0, dp(S2));
            form.addView(where);
        }
        EditText input = field(form, "Digite ou dite", draft, true);
        input.setSelection(input.getText().length());
        show(new AlertDialog.Builder(this).setTitle(title).setView(wrap(form)).setNegativeButton("Cancelar", null)
            .setPositiveButton(action, (d, w) -> send.accept(text(input))));
        if (!wear) focus(input);
    }

    private EditText field(LinearLayout parent, String hint, String value, boolean multi) {
        EditText field = u.input(hint, value, multi);
        field.setBackground(u.rounded(BG, BORDER, RADIUS));
        parent.addView(field, Ui.fill(dp(S1), dp(S1)));
        if (wear && multi) parent.addView(u.button("Ditar", OUTLINE, "otg_mic", () -> speak(field::setText)), Ui.fill(dp(S1), dp(S1)));
        return field;
    }

    private LinearLayout form() {
        LinearLayout form = u.column();
        form.setPadding(dp(S6), dp(S2), dp(S6), dp(S2));
        return form;
    }

    private ScrollView wrap(View view) {
        ScrollView container = u.scroller();
        container.setFillViewport(false);
        container.addView(view);
        return container;
    }

    // ---------- Small helpers ----------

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
}
