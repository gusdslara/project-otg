import {
  siDocker, siCaddy, siPostgresql, siNodedotjs, siBun, siGo, siRust, siReact, siUbuntu, siTypescript, siJavascript, siNextdotjs, siSvelte, siOpenjdk,
  siQuarkus, siPython, siAndroid, siDebian, siVite, siRedis, siAngular, siKotlin, siPhp, siLaravel, siMysql, siMariadb, siMongodb, siSqlite, siNginx,
  siApache, siFedora, siArchlinux, siAlpinelinux, siOpensuse, siLinux, siApple, siTailwindcss, siNestjs, siExpress, siDjango, siFlask, siFastapi,
  siSpringboot, siGradle, siApachemaven, siNpm, siPnpm, siGit, siDeno, siDotnet, siRuby, siRubyonrails, siFlutter, siDart, siAstro, siNuxt, siRabbitmq,
  siGrafana, siPrometheus, siRedhat, siRockylinux, siAlmalinux, siLinuxmint, siRaspberrypi, siHtml5, siCss, siElixir, siSwift, siCplusplus, siElectron,
  siCloudflare,
  siPrisma,
  type SimpleIcon,
} from 'simple-icons'

/**
 * Os desenhos das tecnologias, num pedaço à parte: só baixa quem mostra um deles (lib/brands.ts).
 * São os do simple-icons, sem mudança; a licença e as regras de cada um vêm no próprio ícone.
 */
export const drawings: Record<string, SimpleIcon> = {
  docker: siDocker, caddy: siCaddy, postgresql: siPostgresql, nodedotjs: siNodedotjs, bun: siBun, go: siGo, rust: siRust, react: siReact,
  ubuntu: siUbuntu, typescript: siTypescript, javascript: siJavascript, nextdotjs: siNextdotjs, svelte: siSvelte, openjdk: siOpenjdk, quarkus: siQuarkus,
  python: siPython, android: siAndroid, debian: siDebian, vite: siVite, redis: siRedis, angular: siAngular, kotlin: siKotlin, php: siPhp,
  laravel: siLaravel, mysql: siMysql, mariadb: siMariadb, mongodb: siMongodb, sqlite: siSqlite, nginx: siNginx, apache: siApache, fedora: siFedora,
  archlinux: siArchlinux, alpinelinux: siAlpinelinux, opensuse: siOpensuse, linux: siLinux, apple: siApple, tailwindcss: siTailwindcss, nestjs: siNestjs,
  express: siExpress, django: siDjango, flask: siFlask, fastapi: siFastapi, springboot: siSpringboot, gradle: siGradle, apachemaven: siApachemaven,
  npm: siNpm, pnpm: siPnpm, git: siGit, deno: siDeno, dotnet: siDotnet, ruby: siRuby, rubyonrails: siRubyonrails, flutter: siFlutter, dart: siDart,
  astro: siAstro, nuxt: siNuxt, rabbitmq: siRabbitmq, grafana: siGrafana, prometheus: siPrometheus, redhat: siRedhat, rockylinux: siRockylinux,
  almalinux: siAlmalinux, linuxmint: siLinuxmint, raspberrypi: siRaspberrypi, html5: siHtml5, css: siCss, elixir: siElixir, swift: siSwift,
  cplusplus: siCplusplus, electron: siElectron, cloudflare: siCloudflare,
  prisma: siPrisma,
}
