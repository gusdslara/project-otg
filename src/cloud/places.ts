/**
 * Where each provider answers. They are constants: no configuration, request or answer changes them, because a credential goes with every call.
 * Only the tests write here, to put a false provider in their place.
 */
export const places = {
  hostinger: 'https://developers.hostinger.com',
  magalu: 'https://api.magalu.cloud',
  azure: 'https://management.azure.com', azureLogin: 'https://login.microsoftonline.com',
  /** Where Azure keeps the text of the console. The address comes in an answer, so it is only followed there, and without the token. */
  azureBlobs: /^https:\/\/[a-z0-9.-]+\.blob\.(?:core\.windows\.net|storage\.azure\.net)\//,
  google: 'https://compute.googleapis.com', googleToken: 'https://oauth2.googleapis.com/token', googleMetrics: 'https://monitoring.googleapis.com',
  aws: (service: string, region: string) => 'https://' + service + '.' + region + '.amazonaws.com/',
  /** The metadata service of Amazon, Azure and Magalu, and the one of Google. Only reachable from inside the machine. */
  metadata: 'http://169.254.169.254',
  googleMetadata: 'http://metadata.google.internal',
}
