# Panduan ringkas: website awam + trafik langsung (GitHub sahaja, percuma)

Tiga langkah, kira-kira 15 minit. Hanya perlu akaun GitHub dan kunci TomTom. Tiada Render, tiada Supabase, tiada kad.
Kunci TomTom disimpan **sekali sahaja** dalam GitHub Secrets. Jangan letak kunci dalam fail, dalam website atau dalam chat.

Cara ia berjalan: setiap kira-kira 20 minit, GitHub Actions mengambil insiden dan kelajuan TomTom untuk Kulai
(API `traffic/services/5/incidentDetails` untuk kotak 103.30,1.50,103.85,1.95 dan kelajuan di 8 titik pemantauan),
menganalisis kesan kepada akses kecemasan, dan menerbitkan hasilnya bersama website di GitHub Pages. Ia berjalan siang
dan malam walaupun komputer anda dimatikan dan tiada sesiapa membuka website.

## Langkah 1: Repo GitHub dan website awam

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
4. Tab **Actions**: tunggu **Publish website** bertanda hijau. Website kini terbuka untuk semua di
   `https://NAMA-ANDA.github.io/kulai-emergency-response/` (belum ada trafik langsung).

## Langkah 2: Kunci TomTom dalam GitHub Secrets

1. developer.tomtom.com > **Register** (percuma, tiada kad) > **Dashboard > API & SDK Keys** > salin kunci.
2. Repo GitHub > **Settings > Secrets and variables > Actions > tab Secrets > New repository secret**.
   - Name: `TOMTOM_API_KEY`
   - Secret: tampal kunci TomTom
   - Klik **Add secret**. GitHub menyimpannya secara rahsia; ia tidak kelihatan dalam website atau log.
3. **Actions > Publish website > Run workflow**. Dalam log, langkah "Collect live traffic" mesti menunjukkan
   `incidents stored` dan `flow stored`. Selepas itu workflow berjalan sendiri pada minit 7, 27 dan 47 setiap jam.

## Langkah 3: Pastikan trafik langsung benar-benar berfungsi

1. Buka `https://NAMA-ANDA.github.io/kulai-emergency-response/live-traffic.html` > **Status**.
   **Live data check** mesti berkata **VERIFIED: real answers received from api.tomtom.com**.
   Selagi belum VERIFIED, trafik langsung belum berfungsi.
2. Buka dashboard `https://NAMA-ANDA.github.io/kulai-emergency-response/`: status di atas bertukar kepada
   **Live traffic on**, dan insiden TomTom muncul pada peta.
3. Workflow **Check live backend** menyemak setiap 30 minit. Jika data berhenti dikemas kini, ia membuka issue
   "Live traffic check failing" dan GitHub menghantar e-mel kepada anda.

## Perlu tahu

- **Masa kemas kini:** GitHub kadang-kadang memulakan jadual lewat 5 hingga 30 minit. Data dikira semasa selama
  30 minit; jika lebih lama, website menandakannya **Stale/Outdated** dan tidak menggunakannya untuk ETA.
  Website tidak pernah mereka trafik.
- **Had TomTom percuma:** 2,500 permintaan insiden dan 20,000 permintaan kelajuan sebulan. Pengumpul mengira
  penggunaan dan tidak melebihi had itu (insiden kira-kira setiap 18–20 minit, kelajuan setiap 20 minit).
- **60 hari tanpa perubahan:** GitHub menghentikan jadual dalam repo awam yang tiada aktiviti selama 60 hari dan
  menghantar e-mel amaran. Buka **Actions > Publish website > Enable workflow** untuk menyambung semula, atau buat
  apa-apa commit kecil.
- **Tidak tersedia dalam cara GitHub sahaja** (perlukan backend Render): laluan ke titik yang diklik pada halaman
  Live Traffic, kelajuan langsung jalan yang diklik, laluan TomTom atas permintaan, lapisan jubin trafik TomTom,
  dan isyarat kecemasan antara peranti (isyarat hanya sampai ke tab lain dalam pelayar yang sama).
- **Amaran Telegram (pilihan):** tambah secret `TELEGRAM_BOT_TOKEN` dan `TELEGRAM_CHAT_IDS` (cara mendapatkannya ada
  dalam bahagian "Telegram alerts" dalam `DEPLOYMENT.md`).

## Pilihan lain: backend Render (24 jam, setiap 5–20 minit tepat, berbayar)

Jika kemudian anda mahu kemas kini yang lebih tepat dan fungsi atas permintaan, ikut `DEPLOYMENT.md` langkah 3–9
(TomTom, Supabase, Render) dan tetapkan pemboleh ubah repo `BACKEND_URL`. Workflow akan berhenti mengumpul sendiri dan
website membaca backend Render.

Masalah biasa: log "Collect live traffic" berkata `TomTom refused the API key (HTTP 403)` = kunci salah (kemas kini
secret `TOMTOM_API_KEY`). Website kata "No live traffic data has been published yet" = workflow belum berjaya; buka
tab Actions dan lihat log.
