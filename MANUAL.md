# NPH Companion — Manual de operação e manutenção

Documento de referência para qualquer pessoa (humana ou agente) que for mexer no app.
Última atualização: 2026-10-11 (deploy com upload de PDF na brain4care).

## O que é

App de **apoio à decisão em pesquisa** (NÃO é dispositivo médico) para acompanhamento
de pacientes com **hidrocefalia de pressão normal (HPN / iNPH)**, cobrindo o caminho
completo do *tap test* (LP de prova) / shunt em um único lugar.

PWA (funciona offline no celular, instalável em iOS/Android) + servidor de análise.
O dado vive **no aparelho** (IndexedDB, código de paciente pseudônimo); o servidor só
serve para ML de imagem, extração de PDF e armazenamento central opcional.

## Onde cada coisa está

| Peça | Onde |
|---|---|
| Código-fonte (única fonte) | `/root/hermes-web/medical-suite/nph-companion/nph-app/` (no container core; o host `ein-od-milvado` monta o mesmo caminho) |
| Imagem docker em produção | host `ein-od-milvado`: `nph-companion:local` (rebuild a partir do código-fonte acima) |
| Container em produção | host: `docker ps --filter name=nph-companion` — porta `127.0.0.1:8094` → API interna 8000 |
| Banco de dados | volume docker `nph-data` → `/data` no container (`/data/nph.sqlite` + `/data/uploads`) |
| Roteamento público | `host:/root/traefik/dynamic/nph.yml` → `nph.gomrlaw.com` (atrás de **Cloudflare Access** — login obrigatório) |
| Ponte litellm (LLM) | unit systemd `bridge-litellm-8103-10-200-0-1` (host), criada pelo `gestor-bridges.py`; linha correspondente em `/root/fleet-guards/bridges.desejadas.conf` |

## As abas

| Aba | O que faz | Onde roda |
|---|---|---|
| **Gait TUG** | Timed Up and Go instrumentado (celular no bolso da frente): segmentação de fases, passos, cadência, velocidade, variabilidade. Critérios de resposta ao tap test pré/pós. | no celular (offline) |
| **Imaging** | Upload DICOM (ou foto de fatia): window/level, Evans index manual, callosal angle, e no servidor: segmentação + Evans automático + likelihood de NPH. | viewer no celular, ML no servidor |
| **Cognition** | Bateria cognitiva digital (Stroop, TMT A/B, one-back, fluência, etc.) + escalas (MMSE/MoCA/FAB/iNPHGS/mRS). Comparação pré/pós com índice executivo/psicomotor. | no celular |
| **brain4care** | Compliance intracraniana não-invasiva: P2/P1 e time-to-peak por posição (deitado/sentado/em pé), **upload de waveform CSV**, **upload do PDF do relatório brain4care**, classificação de pulsos, interpretação com thresholds da literatura, mudança pré/pós tap test. | no celular (servidor p/ PDF) |
| **Report** | Compósito por paciente: checklist, respostas do tap test, likelihood de imagem, compliance; exporta PDF/JSON. | no celular |

Ordem da jornada no app: Patients → **brain4care** (primeira coisa no screening) → … → Decision (o veredito precisa da leitura de compliance).

## Pipeline do PDF brain4care (o que foi entregue em 2026-10-11)

Fluxo: **PDF → `pypdf` (texto) → LLM (litellm, JSON estrito) → fallback regex → resposta JSON**.

- Endpoint: `POST /api/icp/report/pdf` (multipart `file` + `position`, `patient_code`, `phase`, `store`).
- Serviço: `backend/nph_backend/services/pdf_report.py`
  - `extract_text` — pypdf; se o PDF for escaneado (sem camada de texto) → `method: "none"` com mensagem clara.
  - `llm_extract` — chama `{NPH_LITELLM_URL}/v1/chat/completions` com model `{NPH_LITELLM_MODEL}`,
    **timeout 12s read / 3s connect** (decisão de 2026-10-11: se o gateway de modelos estiver
    lento/fora, o upload não trava — cai no regex em ~12s).
  - `regex_candidates` — fallback sem LLM: janelas de 1200 chars em torno de rótulos de posição
    (PT/EN/ES mapeados em `_POS_WORDS`), procura `P2/P1` e `TTP`.
- Resposta: `{method: "llm"|"regex"|"none", positions: [{position, p2p1, ttp, heart_rate, duration_min,
  compliance_status, interpretation}], summary, filename}`. O router enriquece cada linha com
  `summarize_manual()` (mesmo texto/status do caminho manual).
- Frontend: `frontend/src/pages/Brain4care.tsx` — card "Import brain4care PDF report" (botão de
  upload) + card de resultado com tabela por posição e botões **Apply** (preenche o formulário
  manual) e **Save** (grava registro com `source: "pdf_report"`).

**"Extrair a curva em si" do PDF (digitizar o gráfico) NÃO foi implementado** — ver Roadmap.
O PDF do sensor traz os números por posição; a re-análise de waveform continua pelo
upload CSV/TXT (card "Import waveform").

## Como testar

```bash
# backend (python 3.11+, igual à imagem)
cd nph-app/backend
python3 -m venv /tmp/nphvenv && /tmp/nphvenv/bin/pip install -r requirements.txt
/tmp/nphvenv/bin/python -m pytest -q
# 2026-10-19: 29 passed (21 + 8 do review gate / CORS nativo / LLM think-strip)

# frontend
cd nph-app/frontend
npm install
npm test            # vitest (90 testes: motion/native merge, TUG, ICP, scoring, journey, report/baseline, dedup PDF, auth/platform…)
npm run build       # tsc --noEmit + vite build → dist/
```

Os testes do PDF estão em `backend/tests/test_icp_pdf.py` (LLM mockado; regex de verdade;
inclui um teste que garante que a falha de conexão com o LLM é rápida).

## Como deployar (rebuild + troca do container)

O código-fonte vive no container core; o build roda no host (`ssh fleet`).

```bash
# 1. build (roda no host; ~2-5 min)
cd /root/hermes-web/medical-suite/nph-companion/nph-app
docker build -t nph-companion:local .

# 2. smoke test da imagem ANTES de trocar a produção
docker run --rm nph-companion:local python -c \
  "import nph_backend.main as m; from fastapi.testclient import TestClient; c=TestClient(m.app); print(c.get('/api/health').json())"

# 3. swap (mesmo volume, mesma porta, MESMOS envs abaixo — não inventar outros)
MK=$(docker exec litellm-proxy sh -c 'printenv LITELLM_MASTER_KEY')
docker stop nph-companion && docker rm nph-companion
docker run -d --name nph-companion --restart unless-stopped \
  -p 127.0.0.1:8094:8000 -v nph-data:/data \
  -e NPH_LITELLM_KEY="$MK" \
  -e NPH_LITELLM_URL="http://10.200.0.1:8103" \
  -e NPH_LITELLM_MODEL="airouter/Qwen3.8" \
  nph-companion:local

# 4. verificar
curl -s http://127.0.0.1:8094/api/health        # {"status":"ok",...}
curl -s http://127.0.0.1:8094/openapi.json | python3 -c "import json,sys;print([p for p in json.load(sys.stdin)['paths'] if 'icp' in p])"
```

Acesso público continua `https://nph.gomrlaw.com/` (Cloudflare Access pede login).
Após deploy, hard refresh no celular (o PWA tem service worker — se parecer "código antigo",
é cache do SW: desinstalar/limpar dados do site resolve).

### Variáveis de ambiente da API (documentadas também em deploy/README.md)

| Variável | Produção (host) | Significado |
|---|---|---|
| `PORT` | 8000 (interna) | porta do uvicorn |
| `NPH_DATA_DIR` | `/data` (volume `nph-data`) | SQLite + uploads |
| `NPH_FRONTEND_DIST` | `/srv/frontend/dist` | PWA buildado, servido em `/` |
| `NPH_CORS_ORIGINS` | `*` | origens permitidas |
| `NPH_CORS_ORIGIN_REGEX` | `^(capacitor\|ionic\|https?)://localhost(:\d+)?$` | regex adicional de origens — libera o shell iOS/Android (Capacitor) mesmo com `NPH_CORS_ORIGINS` fixado na origem do PWA |
| `NPH_LITELLM_URL` | `http://10.200.0.1:8103` | gateway litellm via ponte (container está na rede docker `bridge`, gw 10.200.0.1) |
| `NPH_LITELLM_KEY` | master key do litellm-proxy (via `docker exec litellm-proxy printenv LITELLM_MASTER_KEY`) | **secreta — nunca fixar no repo** |
| `NPH_LITELLM_MODEL` | `airouter/Qwen3.8` | modelo de extração do PDF |
| `NPH_REVIEW_PASSWORD` | vazio (desligado) | **opcional** — senha compartilhada (HTTP Basic, usuário `NPH_REVIEW_USER`, padrão `reviewer`) em todas as rotas exceto `/api/health`. Para builds de revisão/demo sem Cloudflare Access. Em produção deixar vazio. |
| `NPH_REVIEW_USER` | `reviewer` | usuário do HTTP Basic acima |

## A ponte litellm (o que quase sempre quebra primeiro)

O container nph está na rede docker `bridge` (gateway `10.200.0.1`). Para falar com o
litellm-proxy (que só escuta em `127.0.0.1:8103` no host), existe um socat
**`10.200.0.1:8103 → 127.0.0.1:8103`**, gerenciado por `/root/fleet-guards/gestor-bridges.py`
no host (fonte da verdade: `/root/fleet-guards/bridges.desejadas.conf`, linha
`bridge|8103|litellm|127.0.0.1:8103|…nph-companion (brain4care PDF)`).

- Verificar: `ssh fleet 'systemctl status bridge-litellm-8103-10-200-0-1'` e
  `docker exec nph-companion python -c "import httpx; print(httpx.get('http://10.200.0.1:8103/v1/models', timeout=5).status_code)"`
  (401 = ponte OK, só falta chave; timeout = ponte fora).
- **Nunca criar unit à mão** — editar a linha no `bridges.desejadas.conf` e rodar
  `python3 /root/fleet-guards/gestor-bridges.py --apply` (o timer roda de hora em hora de qualquer jeito).
- Se o gateway de modelos (litellm-proxy) estiver com upstreams caídos, o LLM dá timeout
  e o parser cai no **regex fallback** — o app continua funcionando, só extrai pior em
  PDFs fora do formato esperado. Isso é problema do litellm-proxy, não do app.

## Thresholds clínicos usados (referência rápida)

- **P2/P1** (ratio de amplitudes do pulso): ≤1.3 *preserved* · 1.3–1.5 *borderline* · >1.5 *reduced*
  (função `interpret()` em `icp_waveform.py`; Brasil et al. 2025: 0.8 sens 92%, 1.4 espec 90%).
- **TTP** (time to peak, normalizado): ≥0.3 sugestivo de hipertensão intracraniana (Brasil 2025: espec 92%).
- **Classe de pulso** (Brasil/Frigieri): 1 = P1>P2 (normal) · 2 = P1≈P2 · 3 = P2>P1 · 4 = único/arredondado.
- **Resposta ao tap test** (gait): TUG ≥10% ou ≥5s mais rápido (Ishikawa 2016); ≥20% menos passos (guidelines japonesas).
- Protocolo brain4care em iNPH: 5 min deitado/sentado/em pé, antes e depois da LP de 50 mL.
- Estudo de referência do P2/P1 no tap test: Vilela et al. 2023 (28 pacientes).

## Problemas conhecidos (abertos)

1. ~~`test_api.py::test_end_to_end_patient_flow` falha~~ — **resolvido em 2026-10-13 sem mexer nos
   thresholds** (ver Histórico). O teste esperava `reduced` para P2/P1 1.25, o que contradizia a
   banda implementada (≤1.3 preserved). Qualquer mudança de threshold continua sendo decisão
   clínica do Raphael; o teste agora importa `P2P1_NORMAL_MAX`/`P2P1_HIGH` e quebra se eles mudarem.
2. **Litellm-proxy com upstreams fora** (estado em 2026-10-11): toda chamada
   `/v1/chat/completions` dá timeout ~40s, inclusive `local/qwen2.5-7b`. O parse de PDF
   funciona via regex, mas sem LLM. Verificar os upstreams (airouter/openrouter) do litellm-proxy.
3. **PDF escaneado (foto/print)**: sem camada de texto o parser retorna `method:"none"`.
   Não há OCR no app (de propósito, por YAGNI — ver Roadmap).

## Roadmap (ideias, nenhuma aprovada)

- **Curva a partir do PDF**: digitalizar o gráfico de waveform desenhado no PDF
  (exibir a análise de pulso: classe, pulso médio, P1/P2/P3) a partir do relatório em si,
  sem precisar do export CSV. Exige um PDF real do sensor para calibrar (escala do eixo,
  janela do gráfico). Nenhum PDF de exemplo real foi recebido até 2026-10-11.
- **OCR para PDF escaneado** (ex.: pypdf → imagem → OCR) — mesmo requisito: PDFs reais.
- **Armazenar o arquivo PDF** junto do registro (hoje só extrai; o arquivo vai pro lixo do browser).
- **Teste do pipeline LLM com gateway real** (hoje mockado; quando o litellm-proxy voltar a
  responder, rodar um PDF real de ponta a ponta e conferir se o JSON do LLM bate com o regex).

## Histórico de mudanças relevantes

- **2026-10-13**: três correções no frontend achadas num walkthrough automatizado (Playwright,
  viewport de celular, 0 erros de console). Lógica extraída para `src/lib/report.ts` e
  `src/lib/icp.ts` com 15 testes novos em `src/tests/report.test.ts`.
  1. **Report ignorava dados da fase Screening.** Os itens "at the first visit", o Baseline TUG
     e as comparações pré/pós liam só registros `pre_tap_test`; num percurso só com Screening
     tudo aparecia "not assessed"/"–" apesar de o app dizer que o tap test é opcional. Agora
     `baselineRecord()` usa o `pre_tap_test` mais recente e cai para `screening`; o rótulo mostra
     a fase usada (ex.: "first visit (Screening)").
  2. **Evans manual escondia o valor do ML.** `manual.evansIndex ?? server.evans_index` fazia uma
     medição manual grosseira (0.27) sobrepor o ML (0.357) sem aviso. A medição manual continua
     primária, mas o Report mostra os dois valores ("manual 0.27 · ML 0.36") e um badge
     "manual and ML disagree" quando ficam em lados opostos do limiar. Mesmo tratamento para o
     ângulo caloso.
  4. **Backend `test_end_to_end_patient_flow` verde sem alterar thresholds.** O teste pedia
     `reduced` para uma onda sintética com P2/P1 1.25 (banda verde). Agora usa uma onda com
     P2/P1 = `P2P1_HIGH` + 0.1 (≈1.62 → `reduced`), e fixa explicitamente as três bandas
     (1.25 → preserved, 1.4 → borderline, >1.5 → reduced) importando as constantes do serviço.
     De quebra, o upload de imagem no teste passa `phase=baseline` explicitamente — o endpoint
     usa `screening` por padrão (tap test opcional) e o `summary` era checado em `baseline`.
     Resultado: 21/21 backend, 69/69 frontend.
  5. **Build de revisão no Hugging Face Space (2026-10-18)** — `mmrech/nph-companion-review`,
     SDK docker, mesmo Dockerfile. Público + senha: middleware opt-in `NPH_REVIEW_PASSWORD`
     (HTTP Basic, usuário `reviewer`; `/api/health` fica aberto para o healthcheck). Em produção
     a variável fica vazia e nada muda. Paridade com produção: `NPH_LITELLM_URL=https://router.huggingface.co`
     e `NPH_LITELLM_MODEL=Qwen/Qwen3-8B` (endpoint Chat Completions do HF; o mais próximo do
     `airouter/Qwen3.8`), `NPH_LITELLM_KEY` = token HF com permissão de inferência (secret do Space).
     `/api/health` agora expõe `llm.{url,model,key_configured}` e `review_gate` (nunca a chave).
     `llm_extract` descarta blocos `<think>…</think>` de modelos de raciocínio antes de procurar o
     JSON. Testes: `tests/test_review_gate.py` (7). Backend 28/28.
  6. **Shell iOS (Capacitor) — 2026-10-19.** Ver `nph-app/deploy/IOS.md`. Mesmo bundle web
     empacotado em WKWebView (`frontend/ios/`, `capacitor.config.ts`, Info.plist com
     NSMotion/NSCamera/NSPhotoLibrary, retrato). Mudanças no web necessárias para o app nativo:
     `apiFetch` centraliza todas as chamadas (o import de PDF usava URL relativa e falharia no
     app), campo "Server password" em Patients, SW não registrado no shell, `storage.persist()`.
     Backend: o review gate agora deixa passar preflight OPTIONS e devolve CORS nos 401 (antes a
     ordem dos middlewares bloqueava clientes cross-origin); `NPH_CORS_ORIGIN_REGEX` libera
     `https://localhost` / `capacitor://localhost` por padrão. Verificado sem Mac: WebKit/iPhone 14
     (35 telas, 0 erros), simulação do shell (bundle em uma origem, API em outra com senha).
     Pendente: build no Xcode / GitHub Actions macOS, TestFlight (conta Apple Developer).
  7. **Gravação de marcha com a tela apagada (plugin NativeMotion, iOS) — 2026-10-19.** O iOS
     suspende o JavaScript ao bloquear a tela, então o `devicemotion` morria no bolso. Plugin
     Swift local (`NativeMotionPlugin.swift`): CoreMotion a 100 Hz em buffer nativo com a tela
     apagada pelo sensor de proximidade (app continua ativo, como numa ligação) + `CMSensorRecorder`
     como rede de segurança se o app for suspenso (acelerômetro a 50 Hz, sem giroscópio; o
     intervalo é preenchido e sinalizado em `src/lib/motion.ts`). Mesmas unidades do DOM, mesma
     `analyzeTug`. Texto do protocolo corrigido ("screen off is fine" era falso). Também: botão
     Start reaparece após gravação sem dados; `requestPermission()` do Chromium que responde
     'prompt' não bloqueia mais a gravação (Android). 14 testes novos; e2e WebKit/Chromium com
     bridge falsa.
  8. **CI iOS no GitHub Actions (macOS) — 2026-10-20.** Repo privado `matheus-rech/nph-companion`
     (este diretório é a raiz). `.github/workflows/ios.yml`: build do app + alvo `AppUITests`
     (XCUITest, `SmokeTests.swift`) no simulador iPhone 16 / iOS 26.2, gravação de tela
     (`smoke.mp4`), screenshots por passo e `.app` como artefato `ios-simulator-smoke`. O
     primeiro ciclo de CI achou e corrigiu: 2 nomes de API do CoreMotion no plugin; o plugin
     **não estava registrado** (o template Capacitor 8 cria `CAPBridgeViewController()` no
     `SceneDelegate`, ignorando o storyboard — registro movido para lá); e dois detalhes do
     teste de UI. Run verde: smoke test de ~95 s em todas as abas. Falta: teste no bolso em
     iPhone físico e TestFlight.
  3. **Save das linhas do PDF brain4care sem feedback nem dedup.** Toque duplo criava registros
     duplicados. Agora a linha mostra "saved" (desabilitada) após salvar, bloqueia cliques
     concorrentes e reconhece linhas já salvas no histórico (mesma fase, posição, P2/P1, TTP e
     arquivo) — inclusive ao reimportar o mesmo PDF.
- **2026-10-11**: upload de PDF na brain4care no ar em produção.
  - Frontend: botão "Choose PDF report" + tabela de resultado com Apply/Save (o código
    existia desde 2026-10-09 mas o UI não estava ligado — funções `importPdf`/`savePdfRow`
    existiam sem nenhum elemento chamando-as).
  - Backend: endpoint `/api/icp/report/pdf` + `pdf_report.py` (LLM + regex fallback).
    Timeout do LLM reduzido p/ read 12s / connect 3s (antes 90s: upload travava se o
    gateway estivesse fora).
  - Infra: ponte socat `10.200.0.1:8103` criada pelo gestor-bridges (antes só existia p/
    hermes-net/open-webui/extract — o container nph, na rede `bridge`, não alcançava o litellm).
  - Env `NPH_LITELLM_KEY`/`URL`/`MODEL` injetados no container.
  - `requirements.txt`: pin `sqlmodel>=0.0.16,<0.0.17` (0.0.17+ quebra os modelos com
    datetime naive do `db.py`).
  - Imagem anterior em produção (build 2026-10-05) não tinha a feature de PDF de jeito nenhum.
- 2026-09-22: pacote recebido do dono (upload), alocado na suite medical. Origem: `ORIGEM.md`.
- 2026-09-26: domínio `nph.gomrlaw.com` criado (traefik `nph.yml`).

## Origem e dono

- Fonte original: upload do dono (Raphael) em 2026-09-22 — ver `ORIGEM.md` (sha256 do zip).
- O dono usa o app no celular; o servidor é infraestrutura. Regra de ouro do dono:
  **se for difícil, não mexer** (fora do escopo, preferir não tocar).
- Este servidor não usa subagentes por ordem do dono — trabalho sempre inline.
