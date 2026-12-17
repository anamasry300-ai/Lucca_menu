# Lucca menu assistant

The assistant is a standalone widget in `menu/`. It uses the same catalog as the customer cards (`getPublishedItems`, `getAccessibleCategories`), including visible synchronized changes when the menu is configured for Supabase. It does not read orders, stock, CRM data or admin credentials. Sold-out items do not enter recommendations. A price lookup uses the published item directly. AI ranks shortlisted items by ID; the page prints only current menu names, prices and published descriptions. Size/option details and add-to-cart are handled by the existing product sheet. Unlisted items, allergies, delivery and discounts are not guessed. The contact link uses the existing menu WhatsApp setting.

## Deploy the Worker

1. On Cloudflare's **Workers Free** plan, create `lucca-menu-bot` and deploy `lucca-menu-worker.js` as its ES module. Do not upgrade to a paid plan or add a key to the menu page.
2. In D1, create `lucca-menu-quota` and run `lucca-menu-quota.sql` in its console. Bind the database to the Worker as `LIMITS`. Add a Workers AI binding named `AI`. There is no external API key.
3. `/health` reports the binding status. `POST /ask` accepts JSON from the menu's GitHub Pages origin and calls the multilingual `@cf/zai-org/glm-4.7-flash`. The client never posts a conversation history. Keep the worker URL in `menu/menu-assistant.js` in sync with its deployment.

The inference budget is 8 attempts/IP per 10-minute window and 45 attempts/day total (UTC). These counters are stored atomically in a dedicated D1 database. The database does not store chat text or raw IP addresses; expired quota rows are cleaned on the first accepted call of a new day. Cloudflare's account-wide free quota is shared with the other Workers. When a limit or an outage prevents AI recommendations, the existing menu, exact product lookups and the WhatsApp link remain usable. CORS is an origin policy for browsers, not a security credential; the quotas apply to all inference calls.
