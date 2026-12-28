# 🚀 Ministry of Digital Economy - Deployment Guide

This guide covers the complete deployment setup for the Ministry of Digital Economy website using PM2, Nginx, and systemd.

## 📋 Prerequisites

- Ubuntu 20.04+ server
- Root or sudo access
- Domain name pointing to your server
- SSH access to your server

## 🛠️ Installation Steps

### 1. Clone and Setup Repository

```bash
# Clone your repository
git clone https://github.com/yourusername/ministry-of-digital_economy.git
cd ministry-of-digital_economy

# Install dependencies
npm install

# Build the application
npm run build
```

### 2. Run Deployment Script

```bash
# Make the script executable
chmod +x deploy.sh

# Run the deployment script (as root or with sudo)
sudo ./deploy.sh
```

### 3. Configure Domain

Edit the `nginx.conf` file and replace `yourdomain.com` with your actual domain:

```bash
sudo nano /etc/nginx/sites-available/ministry-digital-economy
```

### 4. Setup SSL with Let's Encrypt

```bash
# Install Certbot
sudo apt install certbot python3-certbot-nginx

# Get SSL certificate
sudo certbot --nginx -d yourdomain.com -d www.yourdomain.com

# Test auto-renewal
sudo certbot renew --dry-run
```

### 5. Deploy Application

```bash
# Copy your application to the server directory
sudo cp -r * /var/www/ministry-of-digital_economy/

# Set proper permissions
sudo chown -R www-data:www-data /var/www/ministry-of-digital_economy

# Install dependencies and build
cd /var/www/ministry-of-digital_economy
npm install
npm run build
```

### 6. Start PM2 Application

```bash
# Start the application
pm2 start ecosystem.config.js --env production

# Save PM2 configuration
pm2 save

# Setup PM2 startup
pm2 startup
```

## 🔧 Configuration Files

### Registration storage

`REGISTRATIONS_DATA_SOURCE=db` selects PostgreSQL; `REGISTRATIONS_DATA_SOURCE=csv`
selects CSV storage. Set the PostgreSQL connection string in the server-only
`DATABASE_URL` variable. `NEXT_PUBLIC_SUPABASE_URL` remains a compatibility
fallback for existing deployments; despite its name, never expose its value to
browser code.

The application pool defaults to five connections per Node.js process. Set
`DATABASE_POOL_MAX` to an integer from 1 to 20 to tune it; calculate the total
potential connections as this value multiplied by the number of app processes
and instances. Prefer the provider-supported pooled connection string when
available, and keep the aggregate below the provider's limit with headroom for
migrations and administration. The in-process wait queue defaults to at most
2,000 waiting database operations (`DATABASE_QUEUE_MAX`, range 0–10,000), in
addition to active pool connections. Queue capacity is per process; calculate
the total across all app processes. Waiters time out after five seconds and
over-capacity requests receive HTTP 503 rather than opening more connections.
This is a buffering limit, not a throughput guarantee. During a connection
incident, pause seed/import/export jobs and inspect provider connection counts
and slow-query metrics before restarting jobs or retrying requests.
The migration creates a concurrent expression index for normalized NIN lookups
on its first run; run `npm run db:migrate` during a lower-traffic window and
verify index completion in the provider before targeting high lookup rates.

Public JSON GETs check Redis first: bank and university lists (24 hours),
unfiltered polling-unit data (one hour), the default publication list (30
seconds), publication metadata (five minutes), and aggregate course counts (30
seconds). Redis hits include `X-Shared-Cache: HIT`; per-process fallback hits
show `LOCAL`. Misses are filled from their source and marked `MISS`. Query
variants that could create unbounded cache keys are marked `BYPASS`. The NIN
status endpoint uses the same Redis-first approach
for minimal status results, fresh for 30 seconds and retained up to five
minutes; an outage fallback is marked `stale: true` and omits registration
details. Without a recent cache it returns HTTP 503, never an inferred
verification. Private registration responses, admin/export routes, and large
publication streams are intentionally not cached. Exam-pass issuance always
checks the database directly.

For multi-instance status caching and exam verification rate-limit coordination,
configure `REDIS_URL` with a managed private Redis URL (prefer the `rediss://`
TLS scheme); the application reuses one connection per process. For
lower-throughput or quota-limited deployments, `UPSTASH_REDIS_REST_URL` and
`UPSTASH_REDIS_REST_TOKEN` are also supported. At 1,000 Redis operations/second,
select a provider plan that explicitly supports that throughput and validate it
with a load test. One API
request may perform multiple Redis commands, so size for command volume rather
than request volume; do not assume a free tier will meet a 1,000 requests/second
target. Without shared Redis, cache entries
and exam throttles are per process and reset on restart. When shared Redis is
configured, exam verification fails closed with HTTP 503 if Redis is
unavailable.

All API GET handlers except the protected Redis-sync cron endpoint use a shared
per-IP limit of 120 requests per 10 minutes. The NIN status GET endpoint has
additional limits: 20 lookups per IP per 10 minutes and 5 lookups per normalized
NIN per 15 minutes. Exceeded limits return HTTP 429 with `Retry-After`; counters
use hashed Redis keys and expire automatically. `API_GET_RATE_LIMIT_ENABLED`
defaults to `true`; set it to `false` to disable these GET limits. Only `true`
and `false` are valid values; an invalid value returns HTTP 503. Changing this
variable in Vercel requires a redeploy. It does not disable POST exam limits,
Redis caching, or cron authorization. Without shared Redis, fallback counters
are per process; if configured Redis is unavailable, the endpoint fails closed
with HTTP 503.

### Daily PostgreSQL-to-Redis registration snapshot

The Vercel Cron job at `/api/cron/redis-registration-sync` copies every row and
column in the repository's `registrations` table to a versioned Redis snapshot.
The current repository schema defines no other persistent application tables.
The snapshot contains personal data, including NIN and bank-account fields;
restrict the Redis token to server-side use and secure access to the Upstash
project. The active snapshot is switched only after the full database snapshot
has been written, and the previous version is then removed.

Set `CRON_SECRET` in Vercel and configure the `DATABASE_URL` and Redis variables
described above. The first run creates the initial snapshot; the Hobby schedule
runs once per day at 03:00 UTC, with Vercel's documented timing window of up to
59 minutes. Changes made after a run can therefore remain absent from Redis for
nearly 25 hours. This is not a five-minute or real-time sync. Run the protected
cron endpoint manually after deployment if the initial snapshot is needed
before the next scheduled invocation. Check the function logs for the
`rowCount` and `snapshotId` response; a failed run leaves the previous active
snapshot in place.

### Rewrite (retake) candidates

Rewrite gate rule (checked after registration/verification):

- **has written** — NIN in `data/has-written-nins.enc` (AES-256-GCM): already
  sat the exam, keeps the original timetable path (which ends in the
  congratulations + check-result CTA once their exam day is over).
- **can rewrite** — NIN in `data/rewrite-nins.enc`: rewrite-eligible, UI shows
  the amber "You have been scheduled for a rewrite" notice.
- **else** — any other registered candidate (missed exam day): also
  rewrite-eligible, UI shows the blue "You missed your exam day" notice.

Both lists are stored encrypted; no plaintext NINs are committed. Rewrite
candidates get a single retake session on 28 December 2026, 10:00–10:30 WAT.

- `REWRITE_NIN_KEY` — 32-byte hex decryption key shared by both files.
  Required in Vercel and `.env.local`. Without it neither list loads and the
  gate fails closed (nobody is rewrite-eligible; everyone stays on the
  original timetable path).
- Regenerate after a list change (input CSV must have a `NIN` column):
  - `node --env-file-if-exists=.env.local scripts/generate-rewrite-nins.mjs <has-written.csv> data/has-written-nins.enc`
  - `node --env-file-if-exists=.env.local scripts/generate-rewrite-nins.mjs <can-rewrite.csv> data/rewrite-nins.enc`
- Rewrite exam links use `EXAM_REWRITE_LINK_<COURSE>[_<STREAM>]` (same naming
  rules as `EXAM_LINK_*`, e.g. `EXAM_REWRITE_LINK_AI_CONTENT_CREATION_1`).
  A course with no variable set has no rewrite link yet; candidates then see
  the existing "link not available yet" message. Adding or changing these
  variables requires a redeploy.

Bulk seed/import/export commands are operational jobs, not request handlers.
Run at most one at a time during database pressure and prefer dry runs first.
The application does not currently provide a durable background job queue, so
do not launch bulk work concurrently across app instances or repeatedly retry
failed jobs.

To seed registrations directly from the configured private R2 CSV object:

1. Configure the database and R2 environment variables, including
   `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`,
   `REGISTRATIONS_CSV_BUCKET`, and `REGISTRATIONS_CSV_KEY`.
2. Ensure PostgreSQL TLS is enabled before running `npm run db:migrate`. The
   migration script requires an SSL connection.
3. Run `npm run db:seed-r2 -- --dry-run` to validate and test the upsert in a
   rolled-back transaction. Dry-run is the default.
4. Run `npm run db:seed-r2 -- --apply` to commit. Existing rows with matching IDs
   are updated; rows with new IDs are inserted. Other database rows are not deleted.
5. Verify record counts, then set `REGISTRATIONS_DATA_SOURCE=db` and restart the app.
   Keep the R2 object as a backup until the new source is confirmed.

To seed from a CSV downloaded to the repository's `data` directory, use
`--file` instead. This does not require the R2 environment variables:

```bash
npm run db:seed-r2 -- --file data/registrations_seed.csv
npm run db:seed-r2 -- --file data/registrations_seed.csv --apply
```

The first command validates and runs a rolled-back dry run; use `--apply` only
after reviewing the result. The path is relative to the repository root.

The seed command reads the connection string from `DATABASE_URL` (falling back
to `NEXT_PUBLIC_SUPABASE_URL`).
`DATABASE_SSL=false` disables TLS for the seed command; use that only over a
trusted private network, never over a public connection. The database schema has
required fields and unique constraints, so missing required values or duplicate
NINs, email addresses, phone numbers, or bank/account pairs cause the transaction
to fail without partial writes.

### PM2 Ecosystem Config (`ecosystem.config.js`)
- **App Name**: ministry-digital-economy
- **Port**: 3000
- **Instances**: Max (cluster mode)
- **Memory Limit**: 1GB
- **Logs**: `/var/log/pm2/`

### Nginx Config (`nginx.conf`)
- **Port**: 80 (HTTP) → 443 (HTTPS)
- **Proxy**: Localhost:3000
- **Static Files**: `/_next/static/` and `/public/`
- **Gzip**: Enabled
- **Security Headers**: Configured

### Systemd Service (`pm2.service`)
- **User**: www-data
- **Auto-restart**: Enabled
- **Boot**: Auto-start enabled

## 📊 Monitoring Commands

```bash
# Check PM2 status
pm2 status

# View logs
pm2 logs ministry-digital-economy

# Monitor resources
pm2 monit

# Check Nginx status
sudo systemctl status nginx

# Check Nginx logs
sudo tail -f /var/log/nginx/ministry-digital-economy.error.log
```

## 🔄 Deployment Commands

```bash
# Restart application
pm2 restart ministry-digital-economy

# Reload Nginx
sudo systemctl reload nginx

# Full system restart
sudo reboot
```

## 🚨 Troubleshooting

### PM2 Issues
```bash
# Kill all PM2 processes
pm2 kill

# Delete PM2 startup script
pm2 unstartup

# Restart PM2 daemon
pm2 resurrect
```

### Nginx Issues
```bash
# Test configuration
sudo nginx -t

# Check error logs
sudo tail -f /var/log/nginx/error.log

# Restart Nginx
sudo systemctl restart nginx
```

### Permission Issues
```bash
# Fix ownership
sudo chown -R www-data:www-data /var/www/ministry-of-digital_economy
sudo chown -R www-data:www-data /var/log/pm2

# Fix permissions
sudo chmod -R 755 /var/www/ministry-of-digital_economy
```

## 📁 Directory Structure

```
/var/www/ministry-of-digital_economy/
├── .next/                    # Next.js build output
├── public/                   # Static files
├── src/                      # Source code
├── package.json
├── ecosystem.config.js       # PM2 configuration
└── ...

/var/log/pm2/
├── ministry-digital-economy-error.log
├── ministry-digital-economy-out.log
└── ministry-digital-economy-combined.log

/etc/nginx/sites-available/
└── ministry-digital-economy  # Nginx configuration
```

## 🔒 Security Considerations

- SSL/TLS encryption enabled
- Security headers configured
- Gzip compression enabled
- Static file caching optimized
- Proxy security headers set
- Rate limiting (can be added to Nginx)

## 📈 Performance Optimization

- **PM2 Cluster Mode**: Multiple Node.js instances
- **Nginx Reverse Proxy**: Efficient request handling
- **Static File Caching**: Long-term caching for build files
- **Gzip Compression**: Reduced bandwidth usage
- **Load Balancing**: PM2 handles process distribution

## 🆘 Support

If you encounter issues:

1. Check the logs: `pm2 logs` and `sudo tail -f /var/log/nginx/error.log`
2. Verify configuration: `pm2 status` and `sudo nginx -t`
3. Check permissions and ownership
4. Ensure all services are running: `sudo systemctl status`

---

**Note**: Remember to replace `yourdomain.com` with your actual domain name in all configuration files before deployment.

