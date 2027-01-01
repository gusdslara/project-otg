import { Bot, Box, Container, Database, GitBranch, Laptop, Smartphone, type LucideIcon } from 'lucide-react'
import antigravity from '@/assets/brands/antigravity.svg'
import claude from '@/assets/brands/claude.svg'
import codex from '@/assets/brands/codex.svg'
import { createStore } from './store'

/**
 * Registro único das marcas. O desenho oficial entra sem mudança de forma nem de cor; C/Brand é quem desenha.
 * Agentes: arquivos do pacote lobe-icons (MIT). GitHub, GitLab e tecnologias: simple-icons (CC0, com a licença de cada marca no ícone).
 * As marcas são dos donos delas e aparecem só para dizer qual produto é.
 */
export interface Brand {
  name: string
  /** O ícone de interface que entra no lugar do logo: sem logo, com o ajuste "neutral" ou enquanto o desenho baixa. */
  icon: LucideIcon
  /** Logo de várias cores, em arquivo. */
  file?: string
  /** Logo de uma cor só. */
  path?: string
  color?: string
  /** O desenho está em brands-tech.ts. */
  remote?: true
}
type Show = 'both' | 'light' | 'dark' | 'ink'
/** Onde a cor oficial chega a 3:1 sobre a placa. No outro tema o logo usa a cor do texto (brands.test.ts confere). */
const paint = (hex: string, show: Show) => show === 'both' ? '#' + hex : show === 'light' ? `light-dark(#${hex}, var(--text))` : show === 'dark' ? `light-dark(var(--text), #${hex})` : undefined
const tech = (name: string, hex: string, show: Show, icon: LucideIcon = Box): Brand => ({ name, icon, color: paint(hex, show), remote: true })
/** Sem logo: o nome aparece escrito. Vue e Tauri estão aqui porque a licença do desenho deles não combina com a AGPL. */
const written = (name: string, icon: LucideIcon = Box): Brand => ({ name, icon })

export const brands: Record<string, Brand> = {
  claude: { name: 'Claude', icon: Bot, file: claude },
  codex: { name: 'Codex', icon: Bot, file: codex },
  antigravity: { name: 'Antigravity', icon: Bot, file: antigravity },
  github: { name: 'GitHub', icon: GitBranch, path: 'M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12' },
  gitlab: { name: 'GitLab', icon: GitBranch, color: paint('FC6D26', 'dark'), path: 'm23.6004 9.5927-.0337-.0862L20.3.9814a.851.851 0 0 0-.3362-.405.8748.8748 0 0 0-.9997.0539.8748.8748 0 0 0-.29.4399l-2.2055 6.748H7.5375l-2.2057-6.748a.8573.8573 0 0 0-.29-.4412.8748.8748 0 0 0-.9997-.0537.8585.8585 0 0 0-.3362.4049L.4332 9.5015l-.0325.0862a6.0657 6.0657 0 0 0 2.0119 7.0105l.0113.0087.03.0213 4.976 3.7264 2.462 1.8633 1.4995 1.1321a1.0085 1.0085 0 0 0 1.2197 0l1.4995-1.1321 2.4619-1.8633 5.006-3.7489.0125-.01a6.0682 6.0682 0 0 0 2.0094-7.003z' },
  docker: tech('Docker', '6172FF', 'both', Container),
  caddy: tech('Caddy', '1F88C0', 'both'),
  postgresql: tech('PostgreSQL', '4169E1', 'both', Database),
  nodedotjs: tech('Node.js', '5FA04E', 'both'),
  bun: tech('Bun', '000000', 'light'),
  go: tech('Go', '00ADD8', 'dark'),
  rust: tech('Rust', '000000', 'light'),
  react: tech('React', '61DAFB', 'dark'),
  ubuntu: tech('Ubuntu', 'E95420', 'both', Laptop),
  typescript: tech('TypeScript', '3178C6', 'both'),
  javascript: tech('JavaScript', 'F7DF1E', 'dark'),
  nextdotjs: tech('Next.js', '000000', 'light'),
  svelte: tech('Svelte', 'FF3E00', 'both'),
  openjdk: tech('OpenJDK', '000000', 'light'),
  quarkus: tech('Quarkus', '4695EB', 'both'),
  python: tech('Python', '3776AB', 'both'),
  android: tech('Android', '3DDC84', 'dark', Smartphone),
  debian: tech('Debian', 'A81D33', 'light', Laptop),
  vite: tech('Vite', '9135FF', 'both'),
  redis: tech('Redis', 'FF4438', 'both', Database),
  angular: tech('Angular', '0F0F11', 'light'),
  kotlin: tech('Kotlin', '7F52FF', 'both'),
  php: tech('PHP', '777BB4', 'both'),
  laravel: tech('Laravel', 'FF2D20', 'both'),
  mysql: tech('MySQL', '4479A1', 'both', Database),
  mariadb: tech('MariaDB', '003545', 'light', Database),
  mongodb: tech('MongoDB', '47A248', 'both', Database),
  sqlite: tech('SQLite', '003B57', 'light', Database),
  nginx: tech('NGINX', '009639', 'both'),
  apache: tech('Apache', '7C297D', 'light'),
  fedora: tech('Fedora', '51A2DA', 'dark', Laptop),
  archlinux: tech('Arch Linux', '1793D1', 'both', Laptop),
  alpinelinux: tech('Alpine Linux', '0D597F', 'light', Laptop),
  opensuse: tech('openSUSE', '73BA25', 'dark', Laptop),
  linux: tech('Linux', 'FCC624', 'dark', Laptop),
  apple: tech('Apple', '000000', 'light', Laptop),
  tailwindcss: tech('Tailwind CSS', '06B6D4', 'dark'),
  nestjs: tech('NestJS', 'E0234E', 'both'),
  express: tech('Express', '0A0A0A', 'light'),
  django: tech('Django', '092E20', 'light'),
  flask: tech('Flask', '3BABC3', 'dark'),
  fastapi: tech('FastAPI', '009688', 'both'),
  springboot: tech('Spring Boot', '6DB33F', 'dark'),
  gradle: tech('Gradle', '02303A', 'light'),
  apachemaven: tech('Apache Maven', 'C71A36', 'light'),
  npm: tech('npm', 'CB3837', 'both'),
  pnpm: tech('pnpm', 'F69220', 'dark'),
  git: tech('Git', 'F03C2E', 'both'),
  deno: tech('Deno', '000000', 'light'),
  dotnet: tech('.NET', '512BD4', 'light'),
  ruby: tech('Ruby', 'CC342D', 'both'),
  rubyonrails: tech('Ruby on Rails', 'D30001', 'both'),
  flutter: tech('Flutter', '02569B', 'light'),
  dart: tech('Dart', '0175C2', 'both'),
  astro: tech('Astro', 'BC52EE', 'both'),
  nuxt: tech('Nuxt', '00DC82', 'dark'),
  rabbitmq: tech('RabbitMQ', 'FF6600', 'dark'),
  grafana: tech('Grafana', 'F46800', 'both'),
  prometheus: tech('Prometheus', 'E6522C', 'both'),
  redhat: tech('Red Hat', 'EE0000', 'both', Laptop),
  rockylinux: tech('Rocky Linux', '10B981', 'dark', Laptop),
  almalinux: tech('AlmaLinux', '000000', 'light', Laptop),
  linuxmint: tech('Linux Mint', '86BE43', 'dark', Laptop),
  raspberrypi: tech('Raspberry Pi', 'A22846', 'light', Laptop),
  html5: tech('HTML5', 'E34F26', 'both'),
  css: tech('CSS', '663399', 'light'),
  elixir: tech('Elixir', '8847B9', 'light'),
  swift: tech('Swift', 'F05138', 'both'),
  cplusplus: tech('C++', '00599C', 'light'),
  electron: tech('Electron', '47848F', 'both'),
  cloudflare: tech('Cloudflare', 'F38020', 'dark'),
  prisma: tech('Prisma', '2D3748', 'light'),
  vuedotjs: written('Vue'), tauri: written('Tauri'), sqlserver: written('SQL Server', Database), systemd: written('systemd'),
}
/** Os nomes que o host e os arquivos de projeto usam para a mesma coisa. */
const alias: Record<string, string> = {
  node: 'nodedotjs', nodejs: 'nodedotjs', next: 'nextdotjs', nextjs: 'nextdotjs', postgres: 'postgresql', golang: 'go', java: 'openjdk', ts: 'typescript', js: 'javascript',
  arch: 'archlinux', alpine: 'alpinelinux', 'opensuse-leap': 'opensuse', 'opensuse-tumbleweed': 'opensuse', rhel: 'redhat', rocky: 'rockylinux', macos: 'apple', darwin: 'apple', termux: 'android', raspbian: 'raspberrypi',
  vue: 'vuedotjs', spring: 'springboot', maven: 'apachemaven', tailwind: 'tailwindcss', nest: 'nestjs', rails: 'rubyonrails', mongo: 'mongodb', cpp: 'cplusplus', 'claude-code': 'claude', gh: 'github', glab: 'gitlab',
}
/** Uma marca que o registro não conhece vira a caixa com o nome que veio. */
export const brandOf = (id: string, name = id): Brand => {
  const key = id.toLowerCase()
  return brands[Object.hasOwn(alias, key) ? alias[key]! : key] ?? written(name)
}
export const brandKey = (id: string) => { const key = id.toLowerCase(); return Object.hasOwn(alias, key) ? alias[key]! : key }

/** Os desenhos já baixados. Vazio até a primeira tecnologia aparecer na tela. */
export const drawings = createStore<Record<string, { path: string }> | null>(null)
let loading: Promise<void> | undefined
export const loadDrawings = () => loading ??= import('./brands-tech').then(module => { drawings.set(module.drawings) }, () => { loading = undefined })
