import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { TestContext } from 'node:test'

export type Files = Record<string, string>
/** One pretend project for each stack: its files, what the screen shows of it (the face first) and the packages it asks for, as "name version". */
export interface Sample { files: Files; stack: string[]; packages: string[]; locked?: false }

const j = (value: unknown) => JSON.stringify(value, null, 2)
const npm = (name: string, version: string, more = {}) => ({ ['node_modules/' + name]: { version, resolved: 'https://registry.npmjs.org/' + name + '/-/' + name.split('/').at(-1) + '-' + version + '.tgz', ...more } })

export const samples: Record<string, Sample> = {
  'Next.js com npm': {
    files: {
      'package.json': j({ name: 'loja', dependencies: { next: '^16.0.0', react: '^19' }, devDependencies: { typescript: '^5' }, engines: { node: '>=24' } }),
      'package-lock.json': j({ lockfileVersion: 3, packages: { '': { name: 'loja' }, ...npm('next', '16.1.2'), ...npm('react', '19.2.1'), ...npm('typescript', '5.9.3'), 'node_modules/next/node_modules/semver': { version: '7.7.1', resolved: 'https://registry.npmjs.org/semver/-/semver-7.7.1.tgz' } } }),
      'compose.yaml': 'services:\n  banco:\n    image: postgres:18-alpine\n',
    },
    stack: ['nextdotjs 16.1.2', 'typescript 5.9.3', 'postgresql 18', 'docker'], packages: ['next 16.1.2', 'react 19.2.1', 'typescript 5.9.3'],
  },
  'React com Bun em partes': {
    files: {
      'package.json': j({ name: 'painel', private: true, workspaces: ['web'], packageManager: 'bun@1.3.5' }),
      'web/package.json': j({ name: '@painel/web', dependencies: { react: '^19.2.0' }, devDependencies: { vite: '^8', tailwindcss: '^4' } }),
      'bun.lock': '{\n  "lockfileVersion": 1,\n  "workspaces": { "": { "name": "painel", }, },\n  "packages": {\n    "@painel/web": ["@painel/web@workspace:web"],\n    "react": ["react@19.2.3", "", {}, "sha512-x"],\n    "vite": ["vite@8.0.1", "", { "dependencies": { "a": "1", }, }, "sha512-y"],\n    "tailwindcss": ["tailwindcss@4.2.0", "", {}, "sha512-z"],\n    "vite/nanoid": ["nanoid@3.3.1", "", {}, "sha512-w"],\n  }\n}\n',
    },
    stack: ['react 19.2.3', 'bun 1.3.5', 'tailwindcss 4.2.0', 'vite 8.0.1'], packages: ['react 19.2.3', 'tailwindcss 4.2.0', 'vite 8.0.1'],
  },
  'SvelteKit com pnpm': {
    files: {
      'package.json': j({ name: 'pagina', devDependencies: { svelte: '^5', '@sveltejs/kit': '^2' } }), '.nvmrc': 'v24.4.0\n',
      'pnpm-lock.yaml': "lockfileVersion: '9.0'\n\nimporters:\n\n  .:\n    devDependencies:\n      '@sveltejs/kit':\n        specifier: ^2\n        version: 2.50.0(svelte@5.40.0)\n      svelte:\n        specifier: ^5\n        version: 5.40.0\n\npackages:\n\n  '@sveltejs/kit@2.50.0':\n    resolution: {integrity: sha512-a}\n    engines: {node: '>=18'}\n\n  svelte@5.40.0:\n    resolution: {integrity: sha512-b}\n\nsnapshots:\n\n  svelte@5.40.0: {}\n",
    },
    stack: ['svelte 5.40.0', 'nodedotjs 24.4.0'], packages: ['@sveltejs/kit 2.50.0', 'svelte 5.40.0'],
  },
  'Angular com Yarn': {
    files: {
      'package.json': j({ name: 'gestao', dependencies: { '@angular/core': '^21' } }),
      'yarn.lock': '# yarn lockfile v1\n\n\n"@angular/core@^21":\n  version "21.0.4"\n  resolved "https://registry.yarnpkg.com/@angular/core/-/core-21.0.4.tgz#abc"\n\ntslib@^2.3.0:\n  version "2.8.1"\n  resolved "https://registry.yarnpkg.com/tslib/-/tslib-2.8.1.tgz#abc"\n',
    },
    stack: ['angular 21.0.4', 'nodedotjs'], packages: ['@angular/core 21.0.4'],
  },
  'Quarkus com Maven': {
    files: {
      'pom.xml': '<project>\n<groupId>com.exemplo</groupId><artifactId>precos</artifactId><version>1.0</version>\n<properties><maven.compiler.release>25</maven.compiler.release><quarkus.platform.version>3.31.0</quarkus.platform.version></properties>\n<dependencyManagement><dependencies><dependency><groupId>${quarkus.platform.group-id}</groupId><artifactId>quarkus-bom</artifactId><version>${quarkus.platform.version}</version></dependency><dependency><groupId>io.quarkus.platform</groupId><artifactId>quarkus-bom</artifactId><version>${quarkus.platform.version}</version></dependency></dependencies></dependencyManagement>\n<dependencies><dependency><groupId>io.quarkus</groupId><artifactId>quarkus-rest</artifactId></dependency><dependency><groupId>org.postgresql</groupId><artifactId>postgresql</artifactId><version>42.7.8</version></dependency></dependencies>\n</project>\n',
      '.mvn/wrapper/maven-wrapper.properties': 'distributionUrl=https://repo.maven.apache.org/maven2/org/apache/maven/apache-maven/3.9.12/apache-maven-3.9.12-bin.zip\n',
    },
    stack: ['quarkus 3.31.0', 'openjdk 25', 'postgresql', 'apachemaven 3.9.12'], packages: ['io.quarkus.platform:quarkus-bom 3.31.0', 'io.quarkus:quarkus-rest 3.31.0', 'org.postgresql:postgresql 42.7.8'], locked: false,
  },
  'Spring Boot com Gradle': {
    files: {
      'build.gradle': "plugins {\n  id 'java'\n  id 'org.springframework.boot' version '4.0.1'\n}\nrepositories { mavenCentral() }\njava { toolchain { languageVersion = JavaLanguageVersion.of(21) } }\ndependencies {\n  implementation 'org.springframework.boot:spring-boot-starter-web'\n  implementation 'com.google.guava:guava:33.5.0-jre'\n}\n",
      'gradle/wrapper/gradle-wrapper.properties': 'distributionUrl=https\\://services.gradle.org/distributions/gradle-9.2.1-bin.zip\n',
    },
    stack: ['springboot 4.0.1', 'openjdk 21', 'gradle 9.2.1'], packages: ['com.google.guava:guava 33.5.0-jre', 'org.springframework.boot:org.springframework.boot.gradle.plugin 4.0.1'], locked: false,
  },
  'Android com Kotlin': {
    files: {
      'build.gradle.kts': 'plugins {\n  id("com.android.application") version "9.0.0" apply false\n  id("org.jetbrains.kotlin.android") version "2.3.0" apply false\n}\n', 'app/build.gradle.kts': 'plugins { id("com.android.application") }\nkotlin { jvmToolchain(17) }\ndependencies { implementation("androidx.core:core-ktx:1.17.0") }\n',
      'app/gradle.lockfile': '# trava\nandroidx.core:core-ktx:1.17.0=releaseRuntimeClasspath\nandroidx.annotation:annotation:1.9.1=releaseRuntimeClasspath\nempty=\n',
    },
    stack: ['android', 'openjdk 17', 'kotlin 2.3.0', 'gradle'], packages: ['androidx.core:core-ktx 1.17.0'],
  },
  Go: {
    files: { 'go.mod': 'module exemplo.com/precos\n\ngo 1.26\n\ntoolchain go1.26.1\n\nrequire (\n\tgithub.com/gofiber/fiber/v3 v3.1.0\n\tgithub.com/redis/go-redis/v9 v9.17.0\n\tgolang.org/x/sys v0.40.0 // indirect\n)\n' },
    stack: ['go 1.26.1', 'redis'], packages: ['github.com/gofiber/fiber/v3 3.1.0', 'github.com/redis/go-redis/v9 9.17.0'],
  },
  'Rust com Tauri': {
    files: {
      'src-tauri/Cargo.toml': '[package]\nname = "app"\nrust-version = "1.92"\n\n[dependencies]\ntauri = { version = "2", features = [] }\nserde.workspace = true\n',
      'src-tauri/Cargo.lock': '[[package]]\nname = "app"\nversion = "0.1.0"\n\n[[package]]\nname = "tauri"\nversion = "2.10.0"\nsource = "registry+https://github.com/rust-lang/crates.io-index"\n\n[[package]]\nname = "serde"\nversion = "1.0.230"\nsource = "registry+https://github.com/rust-lang/crates.io-index"\n\n[[package]]\nname = "syn"\nversion = "2.0.1"\nsource = "registry+https://github.com/rust-lang/crates.io-index"\n',
    },
    stack: ['tauri 2.10.0', 'rust 1.92'], packages: ['serde 1.0.230', 'tauri 2.10.0'],
  },
  'Django com uv': {
    files: {
      'pyproject.toml': '[project]\nname = "relatorios"\nrequires-python = ">=3.14"\ndependencies = [\n  "django>=6",\n  "uvicorn[standard]>=0.40",\n]\n',
      'uv.lock': 'version = 1\n\n[[package]]\nname = "django"\nversion = "6.1.4"\nsource = { registry = "https://pypi.org/simple" }\n\n[[package]]\nname = "uvicorn"\nversion = "0.40.0"\nsource = { registry = "https://pypi.org/simple" }\n\n[[package]]\nname = "h11"\nversion = "0.16.0"\nsource = { registry = "https://pypi.org/simple" }\n\n[[package]]\nname = "relatorios"\nversion = "0.1.0"\nsource = { virtual = "." }\n',
    },
    stack: ['django 6.1.4', 'python 3.14'], packages: ['django 6.1.4', 'uvicorn 0.40.0'],
  },
  'Flask com requirements': { files: { 'requirements.txt': 'Flask==3.1.2\nrequests[socks]==2.32.5  # rede\nsolto>=1\n', '.python-version': '3.13\n' }, stack: ['flask 3.1.2', 'python 3.13'], packages: ['flask 3.1.2', 'requests 2.32.5'], locked: false },
  Laravel: {
    files: { 'composer.json': j({ require: { php: '^8.5', 'laravel/framework': '^13.0' } }), 'composer.lock': j({ packages: [{ name: 'laravel/framework', version: 'v13.2.0', 'notification-url': 'https://packagist.org/downloads/' }, { name: 'monolog/monolog', version: '3.10.0', 'notification-url': 'https://packagist.org/downloads/' }] }) },
    stack: ['laravel 13.2.0', 'php 8.5'], packages: ['laravel/framework 13.2.0'],
  },
  'Ruby on Rails': {
    files: { Gemfile: "source 'https://rubygems.org'\ngem 'rails', '~> 8.1'\n", '.ruby-version': '4.0.0\n', 'Gemfile.lock': 'GEM\n  remote: https://rubygems.org/\n  specs:\n    rack (3.2.0)\n    rails (8.1.4)\n      rack (>= 3)\n\nPLATFORMS\n  ruby\n' },
    stack: ['rubyonrails 8.1.4', 'ruby 4.0.0'], packages: ['rails 8.1.4'],
  },
  '.NET': {
    files: { 'Api/Api.csproj': '<Project Sdk="Microsoft.NET.Sdk.Web"><PropertyGroup><TargetFramework>net10.0</TargetFramework></PropertyGroup><ItemGroup><PackageReference Include="Serilog" Version="4.3.0" /></ItemGroup></Project>' },
    stack: ['dotnet 10.0'], packages: ['Serilog 4.3.0'], locked: false,
  },
  Flutter: {
    files: {
      'pubspec.yaml': 'name: app\nenvironment:\n  sdk: ^3.10.0\ndependencies:\n  flutter:\n    sdk: flutter\n  http: ^1.6.0\n',
      'pubspec.lock': 'packages:\n  flutter:\n    dependency: "direct main"\n    description: flutter\n    source: sdk\n    version: "0.0.0"\n  http:\n    dependency: "direct main"\n    description:\n      name: http\n      url: "https://pub.dev"\n    source: hosted\n    version: "1.6.0"\nsdks:\n  dart: ">=3.10.0 <4.0.0"\n  flutter: ">=3.38.0"\n',
    },
    stack: ['flutter 3.38.0', 'dart 3.10.0'], packages: ['http 1.6.0'],
  },
  Elixir: { files: { 'mix.exs': 'defmodule App.MixProject do\n  def project, do: [app: :app, elixir: "~> 1.19"]\nend\n' }, stack: ['elixir 1.19'], packages: [] },
  Swift: { files: { 'Package.swift': '// swift-tools-version: 6.2\nimport PackageDescription\n' }, stack: ['swift 6.2'], packages: [] },
  'C++': { files: { 'CMakeLists.txt': 'project(jogo)\nset(CMAKE_CXX_STANDARD 23)\n' }, stack: ['cplusplus 23'], packages: [] },
  Deno: { files: { 'deno.json': '{}', 'package.json': '{}' }, stack: ['deno'], packages: [] },
  'Só HTML': { files: { 'index.html': '<!doctype html>' }, stack: ['html5'], packages: [] },
  Nuxt: { files: { 'package.json': j({ dependencies: { nuxt: '^4', vue: '^3' } }), 'package-lock.json': j({ packages: { ...npm('nuxt', '4.3.0'), ...npm('vue', '3.6.1') } }), 'compose.yaml': 'services:\n  banco:\n    image: mysql:9.5\n  porta:\n    image: caddy:2.11-alpine\n' }, stack: ['nuxt 4.3.0', 'nodedotjs', 'mysql 9.5', 'caddy 2.11', 'docker'], packages: ['nuxt 4.3.0', 'vue 3.6.1'] },
  'Vue com Vite': { files: { 'package.json': j({ dependencies: { vue: '^3' }, devDependencies: { vite: '^8' } }), 'package-lock.json': j({ packages: { ...npm('vue', '3.6.1'), ...npm('vite', '8.0.1') } }), 'compose.yml': 'services:\n  porta:\n    image: "nginx:1.29"\n' }, stack: ['vuedotjs 3.6.1', 'nodedotjs', 'vite 8.0.1', 'nginx 1.29', 'docker'], packages: ['vite 8.0.1', 'vue 3.6.1'] },
  Astro: { files: { 'package.json': j({ dependencies: { astro: '^6' }, engines: { node: '24' } }), 'package-lock.json': j({ packages: npm('astro', '6.0.2') }) }, stack: ['astro 6.0.2', 'nodedotjs 24'], packages: ['astro 6.0.2'] },
  Electron: { files: { 'package.json': j({ devDependencies: { electron: '^40' }, dependencies: { 'better-sqlite3': '^12' } }), 'package-lock.json': j({ packages: { ...npm('electron', '40.1.0'), ...npm('better-sqlite3', '12.5.0') } }) }, stack: ['electron 40.1.0', 'nodedotjs', 'sqlite 12.5.0'], packages: ['better-sqlite3 12.5.0', 'electron 40.1.0'] },
  'NestJS com Prisma': { files: { 'package.json': j({ dependencies: { '@nestjs/core': '^11', express: '^5', '@prisma/client': '^7' } }), 'package-lock.json': j({ packages: { ...npm('@nestjs/core', '11.1.9'), ...npm('express', '5.2.1'), ...npm('@prisma/client', '7.1.0') } }), 'docker-compose.yml': 'services:\n  banco:\n    image: mariadb:12.1\n  fila:\n    image: rabbitmq:4.2-management\n' }, stack: ['nestjs 11.1.9', 'nodedotjs', 'mariadb 12.1', 'rabbitmq 4.2', 'prisma 7.1.0', 'docker'], packages: ['@nestjs/core 11.1.9', '@prisma/client 7.1.0', 'express 5.2.1'] },
  Express: { files: { 'package.json': j({ dependencies: { express: '^5', mongoose: '^9' } }), 'package-lock.json': j({ packages: { ...npm('express', '5.2.1'), ...npm('mongoose', '9.0.0') } }) }, stack: ['express 5.2.1', 'nodedotjs', 'mongodb'], packages: ['express 5.2.1', 'mongoose 9.0.0'] },
  FastAPI: { files: { 'requirements.txt': '-r requirements/base.txt\n', 'requirements/base.txt': 'fastapi[standard]==0.128.0\n' }, stack: ['fastapi 0.128.0', 'python'], packages: ['fastapi 0.128.0'], locked: false },
  'Só o pedido: package.json sem trava': { files: { 'package.json': j({ dependencies: { next: '16.1.2', react: '^19' }, devDependencies: { typescript: '^5', vite: 'workspace:*' } }) }, stack: ['nextdotjs 16.1.2', 'typescript 5', 'vite'], packages: [] },
  'Só o pedido: trava antiga do Bun': { files: { 'package.json': j({ dependencies: { react: '^19.2.0', express: '>=5 <6' } }), 'bun.lockb': '#!/usr/bin/env bun\n' }, stack: ['react 19.2.0', 'express 5', 'bun'], packages: [] },
  'Só o pedido: pyproject': { files: { 'pyproject.toml': '[project]\nname = "api"\nkeywords = ["django"]\ndependencies = [\n  "fastapi[standard]>=0.115", # a tela\n  "psycopg",\n]\n\n[dependency-groups]\ndev = ["flask~=3.1"]\n' }, stack: ['fastapi 0.115', 'flask 3.1', 'python', 'postgresql'], packages: [] },
  'Só o pedido: Poetry': { files: { 'pyproject.toml': '[tool.poetry.dependencies]\npython = "^3.14"\ndjango = { version = "^6.0", extras = ["argon2"] }\n' }, stack: ['django 6.0', 'python 3.14'], packages: [] },
  'Só o pedido: composer.json': { files: { 'composer.json': j({ require: { php: '^8.5', 'laravel/framework': '^12' } }) }, stack: ['laravel 12', 'php 8.5'], packages: [] },
  'Só o pedido: Gemfile': { files: { Gemfile: "source 'https://rubygems.org'\ngem 'rails', '~> 8.1'\n" }, stack: ['rubyonrails 8.1', 'ruby'], packages: [] },
  'Só o pedido: Cargo.toml': { files: { 'Cargo.toml': '[dependencies]\ntauri = { version = "2", features = [] }\n' }, stack: ['tauri 2', 'rust'], packages: [] },
  'Nada conhecido': { files: { 'notas.txt': 'oi' }, stack: [], packages: [] },
}

/** Writes the files of a project in a folder that goes away with the test. */
export function folder(t: TestContext, files: Files): string {
  const root = mkdtempSync(join(tmpdir(), 'otg-projeto-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  fill(root, files)
  return root
}
export function fill(root: string, files: Files) {
  for (const [name, content] of Object.entries(files)) { mkdirSync(dirname(join(root, name)), { recursive: true }); writeFileSync(join(root, name), content, { mode: /(^|\/)(gradlew|mvnw)$|\.sh$/.test(name) ? 0o755 : 0o644 }) }
}
