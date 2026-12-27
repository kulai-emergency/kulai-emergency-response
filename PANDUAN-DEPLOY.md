# Panduan ringkas: website awam + trafik langsung sentiasa on

Empat langkah, kira-kira 30–45 minit. Butiran penuh (bahasa Inggeris) ada dalam [DEPLOYMENT.md](DEPLOYMENT.md).
Kunci TomTom hanya dimasukkan **sekali**, dalam Render. Jangan letak kunci dalam GitHub, dalam website atau dalam chat.

## Langkah 1: GitHub (website awam)

1. github.com > **New repository**. Nama: `kulai-emergency-response`. Pilih **Public**. Jangan tambah README.
   Klik **Create repository**.
2. Dalam repo itu: **Settings > Pages > Build and deployment > Source: GitHub Actions**.
3. Muat naik isi folder projek ini (unzip dahulu):
   - Dengan Git, dari dalam folder projek:
     ```bash
     git init -b main
     git add .
     git commit -m "Kulai Emergency Response"
     git remote add origin https://github.com/NAMA-ANDA/kulai-emergency-response.git
     git push -u origin main
     ```
   - Atau GitHub Desktop: File > Add local repository > Publish repository.
   - Atau di laman web (maksimum 100 fail sekali): muat naik semua kecuali `frontend/src` dahulu, kemudian buka
     folder `frontend` di GitHub dan muat naik `src`. Jangan muat naik `node_modules` atau `dist`.
4. Tab **Actions**: tunggu **CI** dan **Publish website** bertanda hijau. Website kini terbuka untuk semua di
   `https://NAMA-ANDA.github.io/kulai-emergency-response/` (belum ada trafik langsung).

## Langkah 2: TomTom, Supabase dan Render (backend 24 jam)

**TomTom**
1. developer.tomtom.com > **Register** (percuma, tiada kad).
2. **Dashboard > API & SDK Keys** > salin kunci ("My first API key"). Simpan halaman ini terbuka.

**Supabase (pangkalan data, percuma)**
1. supabase.com > **Start your project** > log masuk dengan GitHub.
2. **New project**: nama `kulai-traffic`, kata laluan pangkalan data yang kuat (simpan baik-baik),
   **Region: Southeast Asia (Singapore)**, pelan Free. Tunggu kira-kira 2 minit.
3. **Connect > Session pooler** > salin rentetan sambungan. Gantikan `[YOUR-PASSWORD]` dengan kata laluan anda.
   Jika kata laluan ada `@ / # ?` atau ruang, tukar kata laluan kepada huruf dan nombor sahaja
   (Project Settings > Database).

**Render (hosting, kira-kira US$7 sebulan setiap servis)**
1. render.com > **Get started** > daftar dengan GitHub, dan benarkan Render melihat repo `kulai-emergency-response`.
2. **Account settings > Billing**: tambah kad (perlu untuk worker yang berjalan 24 jam).
3. **New > Blueprint** > pilih repo `kulai-emergency-response`. Render membaca `render.yaml` dan menunjukkan dua
   servis: `kulai-traffic-worker` dan `kulai-traffic-api` (Singapore).
4. Isi nilai yang diminta:

   | Nama | Nilai |
   |---|---|
   | `TOMTOM_API_KEY` | kunci TomTom anda |
   | `DATABASE_URL` | rentetan Session pooler Supabase (dengan kata laluan) |
   | `ALLOWED_ORIGINS` | `https://NAMA-ANDA.github.io` (huruf kecil, tanpa `/` di hujung) |
   | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_IDS`, `ANTHROPIC_API_KEY` | pilihan; biar kosong atau taip `none` |

5. Klik **Apply**. Tunggu 3–5 minit. Dalam **kulai-traffic-worker > Logs** mesti ada `incidents stored`.
   Jika Render menolak `plan: 0.5c-512mb`, tukar kepada `plan: starter` dalam `render.yaml` dan push semula.

## Langkah 3: Sambungkan website kepada backend

1. Salin alamat servis API dari bahagian atas halaman `kulai-traffic-api` di Render
   (contoh `https://kulai-traffic-api.onrender.com`).
2. GitHub repo > **Settings > Secrets and variables > Actions > Variables > New repository variable**:
   nama `BACKEND_URL`, nilai alamat tadi (tanpa `/` di hujung). Alamat ini awam, bukan rahsia.
3. **Actions > Publish website > Run workflow**. Tunggu hijau.

## Langkah 4: Pastikan trafik langsung benar-benar berfungsi

1. Buka `https://NAMA-ANDA.github.io/kulai-emergency-response/live-traffic.html` > **Status**.
   **Live data check** mesti berkata **VERIFIED: real answers received from api.tomtom.com**.
   Selagi belum VERIFIED, trafik langsung belum berfungsi.
2. Buka dashboard `https://NAMA-ANDA.github.io/kulai-emergency-response/`: status di atas bertukar kepada
   **Live traffic on**, dan insiden TomTom muncul pada peta.
3. Tutup komputer. Beberapa jam kemudian, buka halaman Live Traffic di telefon: masa kemas kini terakhir mesti baru.
   Worker di Render terus mengumpul data setiap 18–20 minit, siang dan malam.

Masalah biasa: `TomTom refused the API key (HTTP 403)` = kunci salah (betulkan `TOMTOM_API_KEY` dalam Render).
`database not reachable yet` = semak `DATABASE_URL`. Website kata pelayan tidak dapat dihubungi = semak
`ALLOWED_ORIGINS` (mesti tepat `https://NAMA-ANDA.github.io`).
