# Freebuff → Deploy eBilikAgamaTV ke Vercel

**Untuk: ejen Freebuff.** Fail ini satu-satunya arahan yang diperlukan untuk
menerbitkan versi terkini projek Next.js ini (UI premium baharu + pembetulan
keselamatan) ke pengeluaran Vercel.

- **Projek:** `freebuff-stream` (Next.js 16.3.2, App Router, Prisma + Neon Postgres)
- **URL pengeluaran:** https://ebilikagamabeta.vercel.app
- **Repo Git:** `muhammadferousnobitadoraemob84-blip/ebilikagama` (branch `main`)
- **Direktori kerja:** `freebuff-stream/`

> ⚠️ **JANGAN** letak rahsia (token/kata laluan/DATABASE_URL sebenar) di dalam
> fail ini atau di dalam git. Nilai sebenar diambil dari environment Freebuff /
> dari Vercel, bukan ditaip di sini.

---

## 0) Env var WAJIB (sahkan dulu sebelum deploy)

Aplikasi akan **fail-closed** (tak boleh login / 500) jika dua ini tiada di Vercel:

| Nama | Nilai | Nota |
|------|-------|------|
| `JWT_SECRET` | rentetan rawak **≥ 16 aksara** | Rahsia tandatangan JWT. Jika hilang, auth tak berfungsi. |
| `DATABASE_URL` | `postgresql://...` (Neon) | Mesti bermula `postgresql://`. Jangan guna SQLite di pengeluaran. |

Pilihan (hanya untuk seed pemilik kali pertama — boleh ditanggalkan selepas akaun wujud):

| Nama | Nilai |
|------|-------|
| `OWNER_INITIAL_USERNAME` | nama pengguna pemilik awal |
| `OWNER_INITIAL_PASSWORD` | kata laluan awal (≥ 8 aksara) |

Set semua di **Production** scope. Jika guna Vercel CLI:

```bash
# jalankan dari freebuff-stream/ — ikut gesaan untuk tampal nilai, pilih "Production"
vercel env add JWT_SECRET production
vercel env add DATABASE_URL production
```

Skema PostgreSQL dicipta automatik (raw SQL dalam `src/lib/db-init.ts`) dan data
di-seed pada permintaan pertama — **tiada setup DB manual diperlukan selepas deploy.**

---

## Pilihan A — Deploy melalui Git push (disyorkan)

Repo ini bersambung terus ke Vercel, jadi push ke `main` akan mencetuskan deploy
pengeluaran secara automatik.

Keadaan repo semasa:
- `main` sudah **4 commit di hadapan** `origin/main` (pembetulan keselamatan +
  landing berimej hero daripada sesi terdahulu).
- Reka bentuk UI **premium** terkini masih **belum di-commit** dalam working tree,
  dalam dua fail sahaja: `src/app/globals.css` dan `src/components/LandingClient.tsx`.

> ⚠️ Working tree juga mengandungi fail WIP lain (Header, admin, sign-in, channels,
> replay, replays) daripada sesi lain yang **belum siap**. **JANGAN** `git add -A`.
> Commit **hanya** dua fail reka bentuk di bawah mengikut laluan tepat.

```bash
cd freebuff-stream

# 1) Commit reka bentuk premium (dua fail sahaja + doc ini)
git add src/app/globals.css src/components/LandingClient.tsx DEPLOY-TO-VERCEL.md
git commit -m "ui: premium creative polish — gold accents, premium cards, motion"

# 2) Sahkan apa yang akan ditolak (patut ~5 commit, tiada fail WIP lain)
git log origin/main..HEAD --oneline

# 3) PASTIKAN env var di bahagian (0) sudah diset di Vercel DULU, kemudian:
git push origin main
```

Selepas push, Vercel membina & menerbitkan sendiri. Teruskan ke **Pengesahan** di bawah.

---

## Pilihan B — Deploy terus melalui Vercel CLI

Guna ini jika push git tidak tersedia. Memerlukan `VERCEL_TOKEN` dalam
environment Freebuff (jangan taip token di sini).

```bash
cd freebuff-stream
npm install
npx prisma generate

# pautkan projek sedia ada & bina
vercel pull --yes --environment=production --token "$VERCEL_TOKEN"
vercel build --prod --token "$VERCEL_TOKEN"
vercel deploy --prebuilt --prod --token "$VERCEL_TOKEN"
```

> Nota: `build` projek ialah `prisma generate && next build` (lihat `package.json`).
> Framework dikesan sebagai Next.js (`vercel.json`).

---

## Pengesahan selepas deploy

```bash
# 1) DB sihat & skema sedia
curl -s https://ebilikagamabeta.vercel.app/api/health/db
#    jangka: {"status":"ok","database":"reachable","schemaReady":true,...}

# 2) Landing page premium dimuatkan (status 200)
curl -s -o /dev/null -w "%{http_code}\n" https://ebilikagamabeta.vercel.app/
```

Semak juga di pelayar:
- Bar aksen tiga warna di paling atas, sapaan emas + pembahagi bintang pada hero.
- **Gambar latar hero** muncul (dikawal oleh tetapan `hero_image` dalam DB
  pengeluaran — jika tetapan itu wujud, imej dipaparkan; jika tidak, aurora
  kecergasan dipaparkan sebagai sandaran).
- Kad ciri premium dengan nombor indeks (01–06) dan jalur CTA dengan kilauan.

---

## Jika deploy gagal

- **Build gagal pada Prisma** → sahkan `DATABASE_URL` wujud & sah (`postgresql://`).
- **500 / login gagal selepas deploy** → `JWT_SECRET` tiada atau < 16 aksara.
- **Imej hero tak muncul** → normal jika tetapan `hero_image` belum diupload
  melalui admin; muat naik sekali dalam panel admin dan ia kekal.

*Fail ini tidak mengandungi sebarang rahsia dan selamat untuk disimpan dalam repo.*
