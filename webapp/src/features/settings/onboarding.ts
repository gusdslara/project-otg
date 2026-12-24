export type Env = 'termux' | 'linux'
const REPO = 'https://github.com/gusdslara/project-otg.git'
export const shellQuote = (value: string) => "'" + value.replace(/'/g, "'\\''") + "'"
export const isTermux = (id: string, name: string) => /termux|celular|android/.test((id + ' ' + name).toLowerCase())

export function onboardingCommands(origin: string, id: string, name: string, env: Env, code?: string) {
  const termux = env === 'termux'
  const auth = code ? 'OTG_ENROLL_CODE=' + shellQuote(code) : 'OTG_HOST_TOKEN=' + shellQuote('SEU_TOKEN_AQUI')
  const args = '--id ' + shellQuote(id || (termux ? 'termux' : 'host')) + ' --name ' + shellQuote(name || (termux ? 'Celular (Termux)' : id || 'host')) + ' --relay ' + shellQuote(origin)
  const install = 'curl -fsSL ' + shellQuote(origin + '/install.sh') + ' | \\\n  ' + auth + ' bash -s -- \\\n    ' + args
  return {
    oneLiner: termux ? 'pkg update -y && pkg install -y curl && \\\n' + install : install,
    installDeps: termux ? 'pkg update -y && pkg install -y git nodejs curl' : '# Requer git e Node.js >= 24\ngit --version && node -v',
    cloneRepo: 'git clone --depth 1 ' + REPO + ' ~/project-otg\ncd ~/project-otg',
    manualSetup: auth + ' node src/main.ts setup \\\n  ' + args,
    existingStart: termux ? 'otg-host start\notg-host status\notg-host logs' : 'systemctl --user restart otg-host\nsystemctl --user status otg-host\njournalctl --user -u otg-host -n 40 --no-pager',
    existingUpdate: 'cd ~/project-otg && git pull --ff-only && \\\n' + auth + ' node src/main.ts setup \\\n  ' + args,
    existingDirectRun: 'cd ~/project-otg && node src/main.ts host ~/.config/project-otg/host.json',
    privateReposTip: termux
      ? '# Opcional: para clonar seus repositórios privados no Termux sem copiar chaves do PC\npkg install -y openssh gh\nssh-keygen -t ed25519 -C "termux"\ncat ~/.ssh/id_ed25519.pub\n# ou: gh auth login'
      : '# Opcional: para repositórios privados nesta máquina\nssh-keygen -t ed25519 -C "otg-host"\n# ou: gh auth login',
  }
}
