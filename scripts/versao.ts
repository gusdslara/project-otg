// Troca a versão nos três lugares que a guardam: package.json, o instalador, que só baixa a versão escrita nele, e o app Android.
//   node scripts/versao.ts 1.2.3      grava
//   node scripts/versao.ts            mostra, e falha se algum for diferente
import { readFileSync, writeFileSync } from 'node:fs'

const places: [file: string, pattern: RegExp][] = [
  ['package.json', /^(  "version": ")([^"]+)(",)$/m], ['scripts/instalar.sh', /^(VERSION=)(\S+)()$/m], ['android/build.gradle.kts', /^( +versionName = ")([^"]+)(")$/m]]
const CODE = /^( +versionCode = )(\d+)()$/m
const path = (file: string) => new URL('../' + file, import.meta.url)
const read = (file: string, pattern: RegExp) => pattern.exec(readFileSync(path(file), 'utf8'))?.[2]
const put = (file: string, pattern: RegExp, value: string) => writeFileSync(path(file), readFileSync(path(file), 'utf8').replace(pattern, (_, before, _old, after) => before + value + after))
const stop = (why: string) => { console.error(why); process.exit(1) }
/** O Android só instala por cima um número maior: 1.2.3 vira 10203. Os apps até a 0.3.1 foram de 1 a 7. */
const codeOf = (version: string) => { const [major, minor, patch] = version.split('-')[0]!.split('.').map(Number); return String(major! * 10_000 + minor! * 100 + patch!) }

const wanted = process.argv[2]
if (wanted !== undefined) {
  if (!/^\d+\.\d{1,2}\.\d{1,2}(-[0-9a-z.]+)?$/.test(wanted)) stop('Use uma versão como 1.2.3, com o segundo e o terceiro número até 99.')
  const before = Number(read('android/build.gradle.kts', CODE))
  if (Number(codeOf(wanted)) < before) stop('O app Android já está no número ' + before + ', e ' + wanted + ' daria ' + codeOf(wanted) + '. Use uma versão maior.')
  for (const [file, pattern] of places) put(file, pattern, wanted)
  put('android/build.gradle.kts', CODE, codeOf(wanted))
}
const found = places.map(([file, pattern]) => [file, read(file, pattern)] as const), version = found[0]![1]
if (!version || found.some(([, other]) => other !== version)) stop('As versões são diferentes: ' + found.map(([file, other]) => file + ' em ' + other).join(', ') + '. Rode node scripts/versao.ts <versão>.')
if (read('android/build.gradle.kts', CODE) !== codeOf(version!)) stop('O versionCode do Android não é o da versão ' + version + ', que é ' + codeOf(version!) + '. Rode node scripts/versao.ts ' + version + '.')
console.log(version)
