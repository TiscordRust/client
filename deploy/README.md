# Independent web host

Use a Linux machine with Docker Compose v2. Point app.example.org here and allow TCP 80/443. Configure TISCORD_WEB_ORIGIN=https://app.example.org on the API host. The API must serve HTTPS and support WebSocket upgrades. No database or LiveKit credentials belong here.

From this directory copy .env.example to .env and replace WEB_DOMAIN and TISCORD_API_URL. The latter is an HTTPS origin without a path. Run these commands from a checkout containing the runtime origin feature.

~~~sh
docker compose config --services
docker compose build web
docker compose up -d --no-build
curl -fsS https://app.example.org/ | grep tiscord-api
~~~

The publisher exits successfully after staging the bundle. Caddy keeps serving it. Expect the API origin in the meta tag. Check browser network requests for /api/me and /ws on the API domain after login. Reconnect, exchange a message and download a test upload. A changed API destination gets its own session. For an error check the exact allowed browser origin and TLS on both hosts.

## Update or roll back

Set TISCORD_WEB_IMAGE to a published image with the runtime origin feature. Record the current image digest before pulling. Use a pinned digest to roll back. After changing the API origin only, repeat just the second command.

~~~sh
docker compose pull web
docker compose run --rm --no-deps web
~~~

Publishing swaps the current bundle after staging. Neither Caddy nor the API needs a restart. Changing WEB_DOMAIN also requires recreating Caddy. For a static host or CDN, publish apps/ui/dist with the tiscord-api meta tag in index.html set to your HTTPS API origin. Keep index.html revalidated and serve assets at the domain root. Leave the tag empty for same-origin deployments.
