/**
 * Para onde o site devolve o navegador no fim da entrada, quando é um programa que espera no próprio aparelho
 * (http://127.0.0.1:porta). É assim no Codex e no Google Drive.
 */
export function returnOf(link: string): URL | undefined {
  try {
    const back = new URL(new URL(link).searchParams.get('redirect_uri') ?? '')
    return back.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(back.hostname) && back.port ? back : undefined
  } catch { return undefined }
}
