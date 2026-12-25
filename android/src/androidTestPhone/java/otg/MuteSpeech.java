package otg;

import android.content.Intent;
import android.speech.RecognitionService;

/** Um serviço de voz que existe, aceita o pedido e nunca responde. Em Java pelo mesmo motivo de FakeSpeech. */
public class MuteSpeech extends RecognitionService {
    @Override
    protected void onStartListening(Intent intent, Callback callback) {
    }

    @Override
    protected void onCancel(Callback callback) {
    }

    @Override
    protected void onStopListening(Callback callback) {
    }
}
