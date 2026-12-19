# libellule-mcp — Audit Présence IA (GEO/AEO)

Serveur MCP (Streamable HTTP) qui vérifie, par de **vraies lectures publiques** (HTML, `robots.txt`, `llms.txt`, `sitemap.xml`), si un site est techniquement prêt à être lu et cité par les moteurs de recherche IA — et retourne un score déterministe **/100** avec la preuve de chaque contrôle.

Édité par **Libellule ECO** (Saguenay, Québec) — Kevin Thibault.
Page de l'offre : https://kallok-code.github.io/libellule-eco/ · Contact : echo.libellule@gmail.com

## En ligne (19 déc. 2026)

| Plateforme | Lien | Accès |
|---|---|---|
| MCPize (hébergé) | https://mcpize.com/mcp/libellule-mcp · endpoint `https://libellule-mcp.mcpize.run/mcp` | OAuth MCPize (compte gratuit) |
| Hugging Face Space | https://huggingface.co/spaces/KallokTherok1994/libellule-mcp · endpoint `https://kalloktherok1994-libellule-mcp.hf.space/mcp` | public, sans clé |
| FiatDock (catalogue x402) | https://fiatdock.com/service/svc_42a0a014-ba38-4106-a9d9-abf3baa33966 | gratuit, appel direct |

## Outils

| Outil | Entrée | Ce qu'il fait réellement |
|---|---|---|
| `audit_presence_ia` | `{"url":"https://exemple.com"}` | Récupère la page (HTML), `/robots.txt`, `/llms.txt` et le sitemap ; évalue 20 contrôles (accès des 5 robots IA, JSON-LD Organization/FAQPage/Article/WebSite, `llms.txt`, sitemap, titre, méta description, canonique, H1, `lang`, Open Graph) ; retourne score /100, note A-F, preuves, plan en 6 étapes, et l'offre d'audit humain. |
| `check_ai_crawlers` | `{"url":"https://exemple.com"}` | Lit `/robots.txt` et rend, pour 10 robots IA (GPTBot, OAI-SearchBot, ChatGPT-User, ClaudeBot, Claude-User, PerplexityBot, Google-Extended, CCBot, Applebot-Extended, Meta-ExternalAgent), autorisé/bloqué + la règle `Allow`/`Disallow` appliquée, et les sitemaps déclarés. |
| `get_audit_offer` | `{}` | Information statique : livrables, prix CAD (500 $ l'audit, 2 500 $ le pack de 5, 99 $/mois la veille), la liste des 12 points et la page de contact. Aucun appel réseau, aucun paiement traité. |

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
  "score": 54,
  "grade": "D",
  "passed": 11,
  "total": 20,
  "category_scores": { "crawler_access": 88, "structured_data": 0, "machine_readable": 0, "on_page": 100 },
  "checks": [
    { "id": "robots_exists", "status": "fail", "max": 5, "evidence": "https://kallok-code.github.io/robots.txt -> 404 : aucun robots.txt, accès permis par défaut" },
    { "id": "llms_txt", "status": "fail", "max": 6, "evidence": "https://kallok-code.github.io/llms.txt -> 404" }
  ],
  "limits": "Analyse statique d'une seule page (l'accueil fourni) ..."
}
```

Le score de la vitrine Libellule ECO elle-même est donc 54/100 (D) : le serveur ne flatte pas son éditeur.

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

## Structure

- `src/tools.ts` — toute la logique (fetch borné, parsing robots.txt, analyse HTML, scoring)
- `src/server.ts` — enregistrement MCP (SDK TypeScript v2, HTTP moderne + repli JSON hérité)
- `tests/` — vitest (unitaires + HTTP)
- `assets/icon.png` — icône 512×512
- `.github/workflows/ci.yml` — CI (npm ci, test, build)

## Licence

MIT — voir `LICENSE`.
