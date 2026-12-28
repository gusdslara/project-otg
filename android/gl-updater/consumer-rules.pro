-keep class otg.updater.** { *; }
# Provedor de cabeçalhos registrado por meta-data (HEADERS_PROVIDER) é criado por reflexão.
-keep class * implements otg.updater.AppUpdater$HeadersProvider { <init>(); }
