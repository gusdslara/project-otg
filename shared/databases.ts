/**
 * O que não pode responder de fora: bancos de dados e o controle do Docker, que entrega a máquina inteira a quem alcança a porta.
 * O servidor (src/system/security.ts) e a aba Rede usam esta mesma lista. Reconhece pela porta de costume, pelo programa e pela imagem.
 */
const PORTS: Record<string, string> = { 5432: 'PostgreSQL', 3306: 'MySQL', 6379: 'Redis', 27017: 'MongoDB', 9200: 'Elasticsearch', 11211: 'Memcached', 1433: 'SQL Server', 2375: 'Docker' }
/** Nome exato do programa, do contêiner ou da imagem: "postgres-exporter" e "redis-ui" não são bancos. */
const NAMES: Record<string, string> = {
  postgres: 'PostgreSQL', postgresql: 'PostgreSQL', postmaster: 'PostgreSQL', postgis: 'PostgreSQL', pgvector: 'PostgreSQL', timescaledb: 'PostgreSQL', 'timescaledb-ha': 'PostgreSQL',
  mysqld: 'MySQL', mysql: 'MySQL', 'mysql-server': 'MySQL', percona: 'MySQL', 'percona-server': 'MySQL', mariadbd: 'MariaDB', mariadb: 'MariaDB', redis: 'Redis', 'redis-server': 'Redis', 'redis-stack-server': 'Redis', valkey: 'Valkey', 'valkey-server': 'Valkey',
  mongod: 'MongoDB', mongo: 'MongoDB', mongodb: 'MongoDB', 'mongodb-community-server': 'MongoDB', elasticsearch: 'Elasticsearch', opensearch: 'OpenSearch', memcached: 'Memcached', sqlservr: 'SQL Server', 'mssql/server': 'SQL Server', 'azure-sql-edge': 'SQL Server',
}
/** "registry.exemplo.com:5000/bitnami/postgresql:18@sha256:…" → "postgresql" */
const imageName = (image: string) => {
  const path = image.toLowerCase().split('@')[0]!.replace(/:[^/:]*$/, ''), parts = path.split('/')
  return parts.slice(-2).join('/') === 'mssql/server' ? 'mssql/server' : parts.at(-1)!
}
const named = (name: string) => Object.hasOwn(NAMES, name) ? NAMES[name] : undefined
/** O nome do que atende nesta porta quando ela não deveria responder de fora. */
export const sensitive = ({ port, process, image }: { port: string; process?: string; image?: string }): string | undefined =>
  (image && named(imageName(image))) || (process && named(process.toLowerCase())) || PORTS[parseInt(port)]
/** A porta que manda no Docker não é banco de dados, e a tela diz isso com outras palavras. */
export const isDocker = (name: string | undefined) => name === 'Docker'
