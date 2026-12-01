package otg;

import android.app.*;
import android.app.job.*;
import android.content.*;
import org.json.JSONObject;
import java.util.concurrent.*;

public final class SessionAlerts extends JobService {
    private static final int JOB = 7313;
    private static SharedPreferences prefs(Context c) { return c.getSharedPreferences("sessionAlerts",Context.MODE_PRIVATE); }
    static boolean enabled(Context c) { return prefs(c).getBoolean("enabled",false); }
    static void enable(Context c,boolean on) {
        prefs(c).edit().clear().putBoolean("enabled",on).apply();
        JobScheduler scheduler=c.getSystemService(JobScheduler.class);
        if(on) scheduler.schedule(new JobInfo.Builder(JOB,new ComponentName(c,SessionAlerts.class))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPeriodic(15*60_000L).setPersisted(true).build());
        else scheduler.cancel(JOB);
    }
    static synchronized void observe(Context c,Client.Machine machine,JSONObject snapshot) {
        if(!enabled(c)) return;
        SharedPreferences prefs=prefs(c);
        JSONObject previous;
        try { previous=new JSONObject(prefs.getString(machine.id,"{}")); } catch(Exception invalid){previous=new JSONObject();}
        JSONObject current=new JSONObject();
        boolean baseline=prefs.contains(machine.id);
        NotificationManager manager=c.getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel("activity","Atividade das sessões",NotificationManager.IMPORTANCE_DEFAULT));
        for(JSONObject row:Client.list(snapshot.optJSONArray("sessions"))) {
            String id=row.optString("id"),state=row.optString("status");
            try {current.put(id,state);}catch(Exception invalid){continue;}
            if(!baseline || state.equals(previous.optString(id)))continue;
            String label;
            switch(state){
                case "em execução":label="Em andamento";break;
                case "aguardando":label="Pendente";break;
                case "pronta":label="Pronta";break;
                case "interrompida":label="Interrompida";break;
                case "erro":label="Erro";break;
                default:continue;
            }
            Intent launch=new Intent(c,OtgActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK|Intent.FLAG_ACTIVITY_CLEAR_TOP);
            launch.setData(new android.net.Uri.Builder().scheme("otg-session").authority("open").appendPath(machine.id).appendPath(id).build());
            PendingIntent tap=PendingIntent.getActivity(c,0,launch,PendingIntent.FLAG_IMMUTABLE);
            Notification notification=new Notification.Builder(c,"activity").setSmallIcon(android.R.drawable.ic_dialog_info)
                .setContentTitle(machine.name+" · "+label).setContentText(row.optString("title")).setVisibility(Notification.VISIBILITY_PRIVATE)
                .setContentIntent(tap).setAutoCancel(true).build();
            manager.notify(machine.id+"/"+id,1,notification);
        }
        // Questions and permission requests: one notification per new pending id, with what is being asked.
        JSONObject known;
        try { known=new JSONObject(prefs.getString(machine.id+"#pending","{}")); } catch(Exception invalid){known=new JSONObject();}
        JSONObject waiting=new JSONObject();
        for(JSONObject item:Client.list(snapshot.optJSONArray("pending"))) {
            String id=item.optString("id"),session=item.optString("session");
            if(id.isEmpty())continue;
            try {waiting.put(id,1);}catch(Exception invalid){continue;}
            if(!baseline || known.has(id) || session.isEmpty())continue;
            String body=item.optString("summary");
            if(body.isEmpty()){
                org.json.JSONArray questions=item.optJSONArray("questions");
                JSONObject first=questions==null?null:questions.optJSONObject(0);
                body=first==null?"":first.optString("question");
            }
            String title=item.optString("title");
            if(title.isEmpty())title="permission".equals(item.optString("kind"))?"Pedido de permissão":"Pergunta";
            Intent launch=new Intent(c,OtgActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK|Intent.FLAG_ACTIVITY_CLEAR_TOP);
            launch.setData(new android.net.Uri.Builder().scheme("otg-session").authority("open").appendPath(machine.id).appendPath(session).build());
            PendingIntent tap=PendingIntent.getActivity(c,0,launch,PendingIntent.FLAG_IMMUTABLE);
            Notification notification=new Notification.Builder(c,"activity").setSmallIcon(android.R.drawable.ic_dialog_info)
                .setContentTitle(machine.name+" · "+title).setContentText(body).setStyle(new Notification.BigTextStyle().bigText(body))
                .setVisibility(Notification.VISIBILITY_PRIVATE).setContentIntent(tap).setAutoCancel(true).build();
            manager.notify(machine.id+"/"+session,2,notification);
        }
        prefs.edit().putString(machine.id,current.toString()).putString(machine.id+"#pending",waiting.toString()).apply();
    }
    private final ExecutorService worker=Executors.newSingleThreadExecutor();
    private Future<?> task;
    @Override public boolean onStartJob(JobParameters params){
        task=worker.submit(()->{
            Client client=new Client(this);
            for(Client.Machine pc:client.machines()){
                if(Thread.currentThread().isInterrupted())return;
                try{observe(this,pc,client.get(pc,"/v1/inventory"));}catch(Exception offline){/* Retry at next scheduled check. */}
            }
            jobFinished(params,false);
        });
        return true;
    }
    @Override public boolean onStopJob(JobParameters params){if(task!=null)task.cancel(true);return true;}
    @Override public void onDestroy(){worker.shutdownNow();super.onDestroy();}
}
