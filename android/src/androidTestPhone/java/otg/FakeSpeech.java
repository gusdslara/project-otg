package otg;

import android.content.Intent;
import android.os.Bundle;
import android.os.RemoteException;
import android.speech.RecognitionService;
import android.speech.SpeechRecognizer;
import java.util.ArrayList;
import java.util.List;

/** Ouve sempre a mesma frase e depois fica calado, com o microfone aberto, até mandarem parar. Em Java porque roda no processo do APK de teste, que não leva a biblioteca do Kotlin. */
public class FakeSpeech extends RecognitionService {
    private boolean said;

    private static Bundle heard(String text) {
        Bundle bundle = new Bundle();
        bundle.putStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION, new ArrayList<>(text.isEmpty() ? List.of() : List.of(text)));
        return bundle;
    }

    @Override
    protected void onStartListening(Intent intent, Callback callback) {
        try {
            callback.readyForSpeech(new Bundle());
            if (!said) {
                said = true;
                callback.partialResults(heard("rode os testes"));
                callback.results(heard("rode os testes de novo " + intent.getStringExtra("android.speech.extra.LANGUAGE")));
            }
        } catch (RemoteException error) {
            throw new IllegalStateException(error);
        }
    }

    @Override
    protected void onCancel(Callback callback) {
        said = false;
    }

    @Override
    protected void onStopListening(Callback callback) {
        try {
            callback.error(SpeechRecognizer.ERROR_NO_MATCH);
        } catch (RemoteException error) {
            throw new IllegalStateException(error);
        }
    }
}
