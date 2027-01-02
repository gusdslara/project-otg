# Avisos de terceiros

O código do Project OTG é [AGPL-3.0](LICENSE). Aqui está o que veio de outros autores e está dentro deste repositório, ou é baixado por um roteiro dele. As marcas são dos donos delas e aparecem só para dizer qual produto é.

As bibliotecas do console (React, Radix, xterm.js, dockview, uPlot, noVNC, Lucide e as outras) e as fontes Geist não estão no repositório: o build do console junta o aviso de cada uma, com este arquivo, em `webapp/dist/licencas.txt`, que o painel mostra em **Ajustes**, **Sobre**. As bibliotecas do servidor são instaladas inteiras, cada uma com a licença na própria pasta.

## Dentro do repositório

| O que | Onde | Licença |
| --- | --- | --- |
| [lobe-icons](https://github.com/lobehub/lobe-icons), logos dos agentes | `webapp/src/assets/brands` | MIT, Copyright (c) 2023 LobeHub |
| [SecLists](https://github.com/danielmiessler/SecLists), lista de senhas fáceis, guardada em resumos | `src/access` | MIT, Copyright (c) 2018 Daniel Miessler |
| [Lucide](https://github.com/lucide-icons/lucide), ícones dos apps Android | `android/src/main/res/drawable` | ISC, Copyright (c) 2026 Lucide Icons and Contributors; parte vem do Feather, MIT, Copyright (c) 2013-present Cole Bemis |

Os logos de tecnologias vêm do [simple-icons](https://github.com/simple-icons/simple-icons) (CC0-1.0), que entra no build. Alguns têm licença própria, como os do Android, Angular, Debian, Git, PHP e Rust: a lista, com a licença e a origem de cada um, sai em `licencas.txt`.

## Dentro dos instaladores completos

O código destes programas não está no repositório. Os pacotes `.deb`, `.rpm` e do Arch, o `.pkg`, o `.exe` e o app do servidor para Android os levam prontos, cada um como programa à parte. Os roteiros em `scripts/` e `android/servidor/` dizem a versão exata e de onde ela vem.

| O que | Onde | Licença |
| --- | --- | --- |
| [Node.js](https://github.com/nodejs/node) | todos | MIT, Copyright Node.js contributors, e as das partes dele, no arquivo `LICENSE` da pasta `node` |
| [PostgreSQL](https://www.postgresql.org/about/licence/), pelo pacote [embedded-postgres](https://github.com/leinelissen/embedded-postgres) | todos | PostgreSQL License, Copyright (c) 1996-2026, The PostgreSQL Global Development Group |
| [Debian](https://www.debian.org/legal/licenses/) | `.exe` e app do servidor | a de cada pacote, em `/usr/share/doc/<pacote>/copyright` dentro da caixa; o código está em [snapshot.debian.org](https://snapshot.debian.org/) |
| [proot](https://github.com/termux/proot), da versão do Termux | app do servidor | [GPL-2.0-or-later](https://www.gnu.org/licenses/old-licenses/gpl-2.0.html), Copyright (C) 2015 STMicroelectronics |
| [talloc](https://talloc.samba.org/), dentro do proot | app do servidor | [LGPL-3.0-or-later](https://www.gnu.org/licenses/lgpl-3.0.html), Copyright (C) Andrew Tridgell e Stefan Metzmacher |

## Baixado por scripts/install-voice.sh

Nada disto vem no pacote do OTG. O roteiro baixa direto de quem publica, sem mudar os arquivos.

| O que | Licença |
| --- | --- |
| [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx), o motor de voz | [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0) |
| [Parakeet Ultra](https://huggingface.co/moondream/parakeet-ultra), da Moondream, treinado a partir do [parakeet-tdt-0.6b-v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3), da NVIDIA. O OTG usa a [versão convertida e reduzida para int8](https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-ultra-int8) pelo projeto sherpa-onnx | [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/) |
| [Silero VAD](https://github.com/snakers4/silero-vad), que acha onde há fala | MIT, Copyright (c) 2020-present Silero Team |
| [Supertonic 3](https://huggingface.co/Supertone/supertonic-3), da Supertone, a voz que lê as respostas. O OTG usa a [versão reduzida para int8](https://huggingface.co/csukuangfj2/sherpa-onnx-supertonic-3-tts-int8-2026-05-11) pelo projeto sherpa-onnx | [OpenRAIL-M](https://huggingface.co/Supertone/supertonic-3/blob/main/LICENSE), com as restrições de uso do anexo A |

## Texto da licença MIT

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Texto da licença ISC

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
