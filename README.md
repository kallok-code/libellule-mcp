# libellule-mcp — Audit Présence IA (GEO/AEO)

Serveur MCP (Streamable HTTP) qui vérifie, par de **vraies lectures publiques** (HTML, `robots.txt`, `llms.txt`, `sitemap.xml`), si un site est techniquement prêt à être lu et cité par les moteurs de recherche IA — et retourne un score déterministe **/100** avec la preuve de chaque contrôle.

Édité par **Libellule ECO** (Saguenay, Québec) — Aurélia Duir.
Page de l'offre : https://kallok-code.github.io/libellule-eco/ · Contact : info.areliaduir@gmail.com

## En ligne (19 déc. 2026)

| Plateforme | Lien | Accès |
|---|---|---|
| MCPize (hébergé) | https://mcpize.com/mcp/libellule-mcp · endpoint `https://libellule-mcp.mcpize.run/mcp` | OAuth MCPize (compte gratuit) — vivant au 25/12/2026 (initialize 200) |
| Hugging Face Space | https://huggingface.co/spaces/KallokTherok1994/libellule-mcp · endpoint `https://kalloktherok1994-libellule-mcp.hf.space/mcp` | public, sans clé — vivant au 25/12/2026 (initialize 200, 3 outils) mais **build périmé** : l'offre embarquée cite encore echo.libellule@gmail.com (redéploiement bloqué, jeton HF invalide) → préférer MCPize |
| FiatDock (catalogue x402) | https://fiatdock.com/service/svc_42a0a014-ba38-4106-a9d9-abf3baa33966 | gratuit, appel direct |
| FiatDock — Audit Présence IA (payant) | https://fiatdock.com/service/svc_81f972f1-4b6d-49ef-b584-afa0a3da966d | 0,01 USDC par appel (x402) |

## Prix (état mesuré le 25/12/2026)

| Voie | Produit | Prix | Preuve |
|---|---|---|---|
| MCP **MCPize** (payant) | `audit_presence_ia` — endpoint `https://libellule-mcp.mcpize.run/mcp` | 0,01 USDC par appel (x402) | `POST tools/call` → **402**, montant 10 000 atomiques, payTo 0x27Ac5f9C0bCE791973e3BAE602c8830B553c8554 (mesuré le 25/12/2026) |
| MCP **Hugging Face Space** (démo publique, héritée) | `audit_presence_ia`, `check_ai_crawlers`, `get_audit_offer` | gratuit — aucun paiement exigé, contact de l'offre périmé (echo.libellule@gmail.com) | `POST /mcp tools/call` → 200, score rendu sans en-tête de paiement |
| FiatDock (catalogue x402) | svc_81f972f1 audit 20 contrôles | 0,01 USDC par appel | gateway FiatDock (402 avant appel) |
| Site x402 direct | `GET /audit/<domaine>` | 0,05 USDC | 402, payTo 0x27Ac5f9C0bCE791973e3BAE602c8830B553c8554 |
| Audit humain (10 requêtes réelles) | 500 $ CAD · pack 5 : 2 500 $ · veille 99 $/mois | `get_audit_offer` / page |

Note : la page mcpize.com affiche « x402 $1/call » côté plateforme alors que `mcpize.yaml` déclare 0,01 USDC — écart dans le tableau de bord MCPize, à corriger côté compte MCPize.

## Outils

| Outil | Entrée | Ce qu'il fait réellement |
|---|---|---|
| `audit_presence_ia` | `{"url":"https://exemple.com"}` | Récupère la page (HTML), `robots.txt`, `llms.txt` et le sitemap ; évalue 20 contrôles (accès des 5 robots IA, JSON-LD Organization/FAQPage/Article/WebSite, `llms.txt`, sitemap, titre, méta description, canonique, H1, `lang`, Open Graph) ; retourne score /100, note A-F, preuves, plan en 6 étapes, et l'offre d'audit humain. |
| `check_ai_crawlers` | `{"url":"https://exemple.com"}` | Lit le `robots.txt` du site et rend, pour 10 robots IA (GPTBot, OAI-SearchBot, ChatGPT-User, ClaudeBot, Claude-User, PerplexityBot, Google-Extended, CCBot, Applebot-Extended, Meta-ExternalAgent), autorisé/bloqué + la règle `Allow`/`Disallow` appliquée, et les sitemaps déclarés. |
| `get_audit_offer` | `{}` | Information statique : livrables, prix CAD (500 $ l'audit, 2 500 $ le pack de 5, 99 $/mois la veille), la liste des 12 points et la page de contact. Aucun appel réseau, aucun paiement traité. |

### Où sont lus `robots.txt`, `llms.txt` et `sitemap.xml`

Les fichiers de site sont cherchés **d'abord dans le répertoire de la page auditée** (ex. `https://org.github.io/projet/robots.txt`), puis, en repli, à la **racine de l'origine** (`https://org.github.io/robots.txt`). Les sites hébergés sous un sous-chemin (GitHub Pages « project site », `/docs`, `/app`) publient ces fichiers à côté de leurs pages : les chercher uniquement à la racine de l'origine produisait des faux négatifs (constaté sur la vitrine Libellule ECO, notée 54/100 au lieu de 72/100). La preuve de chaque contrôle indique l'URL réellement lue et, en cas de repli, l'URL testée en premier.

### Ce que le serveur ne fait pas (limites écrites dans chaque réponse)

- Analyse **statique** d'une seule page ; aucun rendu JavaScript, aucun appel à un modèle IA.
- Le score mesure la **préparation technique** (GEO/AEO). Il ne dit **jamais** si ChatGPT, Perplexity ou Gemini citent réellement le site : cette mesure (10 requêtes réelles) fait partie de l'audit humain payant.
- Seuls les hôtes publics sont acceptés : `localhost`, IP privées, `.local`, schémas non HTTP et ports non standard sont refusés avant tout appel réseau (protection SSRF).
- Aucun secret, aucune clé, aucun paiement. Aucune donnée n'est stockée.

## Essai rapide

```bash
curl -s https://<votre-serveur>/health
# Découverte MCP (Streamable HTTP) : POST /mcp  — outils : audit_presence_ia, check_ai_crawlers, get_audit_offer
```

Exemple de réponse — mesure réelle du 19 déc. 2026 sur `https://kallok-code.github.io/libellule-eco/` (extrait) :

```json
{
  "score": 72,
  "grade": "C",
  "passed": 14,
  "total": 20,
  "category_scores": { "crawler_access": 100, "structured_data": 0, "machine_readable": 100, "on_page": 100 },
  "checks": [
    { "id": "robots_exists", "status": "pass", "max": 5, "evidence": "https://kallok-code.github.io/libellule-eco/robots.txt -> HTTP 200 (88 octets)" },
    { "id": "llms_txt", "status": "pass", "max": 6, "evidence": "https://kallok-code.github.io/libellule-eco/llms.txt -> HTTP 200 (2362 octets)" },
    { "id": "jsonld_present", "status": "fail", "max": 5, "evidence": "aucun <script type=\"application/ld+json\"> dans le HTML reçu" }
  ],
  "limits": "Analyse statique d'une seule page (l'accueil fourni) ..."
}
```

Le score de la vitrine Libellule ECO elle-même est donc 72/100 (C) : le serveur ne flatte pas son éditeur. Les 28 points manquants sont les données structurées JSON-LD, réellement absentes du HTML de la page (0 bloc `ld+json` vérifié) — pas un défaut de l'outil.

## Lancer en local

Node.js 22.12 ou plus.

```bash
npm ci
npm test          # tests unitaires (fetch simulé) + tests HTTP (protocoles MCP 2024-11-05 → 2026-07-28)
npm run build
npm start         # écoute http://127.0.0.1:8080/mcp
npm run test:smoke   # dans un autre terminal
```

## Déployer

Le dépôt contient `mcpize.yaml` (runtime TypeScript, démarrage `node dist/index.js`) et un `Dockerfile` pour [MCPize](https://mcpize.com) : `mcpize deploy` depuis le dépôt lié. Le serveur écoute le `PORT` fourni par la plateforme et expose `/health` et `/mcp`.

**Registre MCP officiel** (`registry.modelcontextprotocol.io`) : `server.json` (serveur distant `streamable-http`, `io.github.kallok-code/libellule-mcp`) validé par `mcp-publisher validate`, publié par le workflow GitHub Actions `.github/workflows/publish-registry.yml` (OIDC, aucun secret) au prochain tag `v*` ou manuellement depuis l'onglet Actions. La publication au registre alimente ensuite PulseMCP et Glama, qui l'importent automatiquement.

## Annuaires MCP

- **Glama** — https://glama.ai/mcp/servers/kallok-code/libellule-mcp : fiche du serveur, score de qualité des définitions d'outils (TDQS), outils exposés et essai en ligne avec le MCP Inspector. Le fichier `glama.json` déclare `kallok-code` comme mainteneur.
- **Registre MCP officiel** — `io.github.kallok-code/libellule-mcp` (`server.json`, serveur distant `streamable-http`).
- **mcpservers.org** — soumission gratuite déposée (en revue).

## Structure

- `src/tools.ts` — toute la logique (fetch borné, parsing robots.txt, analyse HTML, scoring)
- `src/server.ts` — enregistrement MCP (SDK TypeScript v2, HTTP moderne + repli JSON hérité)
- `tests/` — vitest (unitaires + HTTP)
- `assets/icon.png` — icône 512×512
- `.github/workflows/ci.yml` — CI (npm ci, test, build)

## Licence

MIT — voir `LICENSE`.

