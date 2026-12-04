---
title: "Mengamankan AWS Production: WAF, GuardDuty, dan CloudTrail dari Nol"
date: 2026-12-01T20:40:00+07:00
categories: [tutorial]
tags: [aws, waf, guardduty, cloudtrail, cloudwatch, grafana, n8n, discord, security]
description: "Catatan sebulan memasang AWS WAF, alert ke Discord, dashboard Grafana, GuardDuty, dan CloudTrail di akun production. Dijelaskan pakai bahasa sederhana: apa fungsi masing-masing, cara setup, biaya, dan apa yang gak bisa mereka cegah."
ShowToc: true
---
### Pendahuluan
Awalnya cuma pertanyaan sederhana dari atasan: "Domain kita lagi diserang gak sih? Firewall kita pakai apa?" Saya bisa jawab "pakai AWS WAF", tapi waktu itu isinya cuma dua rule buatan sendiri, gak ada log, dan gak ada yang ngecek (jujur agak malu). Dari situ pekerjaannya merembet selama kurang lebih sebulan: WAF dirapikan, log dinyalakan, alert dikirim ke Discord, dibuat dashboard di Grafana buat manajemen, lalu GuardDuty dan CloudTrail ikut diaktifkan.

Tulisan ini rangkuman dari semua itu. Saya usahakan penjelasannya gampang dipahami juga oleh yang bukan orang infra, karena ujung-ujungnya hasilnya harus dijelaskan ke manajemen. Semua nama domain, IP, ID akun, dan nama server di sini sudah saya ganti dengan contoh.

Kalau mau gambaran singkatnya, anggap aplikasi kita itu sebuah gedung:
- **WAF** itu satpam di pintu depan. Dia memeriksa setiap tamu dan bisa menolak yang mencurigakan.
- **CloudTrail** itu CCTV plus buku tamu. Dia merekam siapa melakukan apa di akun AWS, tapi gak menghalangi siapa pun.
- **GuardDuty** itu petugas yang nonton rekaman CCTV terus-menerus dan teriak kalau ada yang aneh.

![Lapisan keamanan dan alur notifikasi](assets/lapisan-keamanan.svg)

### Kebutuhan
- Akun AWS production dengan aplikasi di belakang Application Load Balancer (ALB)
- Akses console AWS dan CloudShell
- n8n dan server Discord untuk notifikasi (opsional)
- Grafana untuk dashboard (opsional)

### Bagian 1: AWS WAF, satpam di pintu depan
WAF (Web Application Firewall) dipasang ke **resource**, misalnya ALB, CloudFront, atau API Gateway, di akun dan region yang sama. Jadi kalau punya akun dev dan prod terpisah, WAF-nya juga terpisah.

Untuk akun dev, saran saya: tutup saja dari internet. ALB dev cukup menerima IP VPN, atau jadikan internal. Lebih aman dan lebih murah daripada pasang WAF lagi.

#### Menambah managed rule
Web ACL production saya awalnya cuma berisi rate limit dan rule yang membatasi Swagger hanya dari IP VPN. Saya tambahkan beberapa **managed rule group** dari AWS (rule siap pakai yang di-maintain AWS):

| Rule group | Fungsinya | Setelan awal |
|---|---|---|
| Amazon IP reputation list | Blok IP yang dikenal sebagai bot dan scanner | Default (langsung Block) |
| Anonymous IP list | Tandai VPN publik, proxy, Tor, IP cloud | Count |
| Known bad inputs | Pola exploit terkenal, misalnya Log4J | Count |
| Core rule set (CRS) | XSS, path traversal, bot tanpa User-Agent, dll | Count |
| SQL database | SQL injection | Count |

Totalnya sekitar 1.188 WCU (kapasitas rule), masih di bawah batas 1.500.

Kenapa banyak yang **Count** dulu? Mode Count artinya WAF cuma mencatat "request ini cocok dengan rule X" tapi tetap meloloskannya. Ini penting supaya kita bisa lihat dulu apakah ada **false positive**, yaitu request user asli yang ikut ketangkap. Contoh rule yang rawan salah tangkap:
- `SizeRestrictions_BODY`: body lebih dari 8 KB, padahal upload foto KTP atau dokumen bisa lebih besar.
- `NoUserAgent_HEADER`: webhook atau aplikasi partner kadang gak kirim User-Agent.
- `CrossSiteScripting_BODY`: editor rich text yang mengirim HTML.
- `GenericRFI_*`: parameter yang isinya URL, misalnya `callback_url`.
- `SQLi_BODY`: teks biasa yang kebetulan mengandung tanda kutip atau kata `select`.
- `HostingProviderIPList`: server partner, uptime checker, atau IP VPN kita sendiri. Rule ini saya biarkan Count **selamanya**.

Setelah satu-dua minggu dan yakin aman, baru rule-rule tersebut diubah ke Block satu per satu.

Urutan prioritas rule yang saya pakai (yang di atas dicek duluan):
1. Restrict-Swagger-Access-VPN
2. AmazonIpReputationList
3. AnonymousIpList
4. RateLimitRule
5. KnownBadInputsRuleSet
6. CommonRuleSet
7. SQLiRuleSet

Logikanya berlapis: **siapa pengirimnya** (reputasi IP), **seberapa banyak** (rate limit), **ke mana tujuannya** (Swagger cuma dari VPN), baru **apa isinya** (SQLi, XSS, exploit).

#### Mengaktifkan log WAF
Tanpa log, kita cuma bisa lihat grafik. Dengan log, kita bisa tahu IP mana, ke URL apa, dan kena rule apa.

1. Buat log group
````
CloudWatch > Logs > Log Management > Create log group

Name      : aws-waf-logs-production-waf
Retention : 2 weeks (14 days)
Log class : Standard
````
Nama log group **wajib** berawalan `aws-waf-logs-`, kalau gak WAF gak mau pakai.

2. Sambungkan ke WAF
````
WAF > Protection packs > production-waf > Configure logging > Enable > CloudWatch Logs

Log group        : aws-waf-logs-production-waf
Redacted headers : authorization, cookie
Filter logs      : (kosongkan selama masa evaluasi)
````
Header `authorization` dan `cookie` disamarkan supaya token user gak ikut tersimpan di log. Header `host` jangan disamarkan, karena kita butuh untuk tahu subdomain mana yang diakses. Kalau nanti mau hemat, filter log bisa diatur cuma menyimpan action BLOCK, COUNT, dan EXCLUDED_AS_COUNT.

Catatan: biaya log dihitung terpisah dari biaya WAF.

#### Query log yang sering saya pakai
Semua query ini dijalankan di **CloudWatch > Logs Insights** dengan scope log group WAF tadi (jangan "All").

Request per subdomain:
```
parse @message /"name":"[Hh]ost","value":"(?<reqHost>[^"]+)"/
| filter reqHost like /example\.com$/
| stats count(*) as hits by reqHost, action
| sort hits desc
```
Pakai nama field `reqHost`, bukan `host`, supaya gak kena error *Ephemeral field is already defined*.

Ringkasan request yang diblok:
```
filter action = "BLOCK"
| parse @message /"name":"[Hh]ost","value":"(?<reqHost>[^"]+)"/
| stats count(*) as hits,
        fromMillis(earliest(@timestamp)) as first,
        fromMillis(latest(@timestamp)) as last
  by httpRequest.clientIp, httpRequest.country, reqHost, httpRequest.uri
| sort hits desc
```

Rule yang masih mode Count gak muncul di `terminatingRuleId`, jadi pakai ini untuk melihat rule apa saja yang "kena":
```
parse @message /"nonTerminatingMatchingRules":\[\{"ruleId":"(?<countedRule>[^"]+)"/
| filter ispresent(countedRule)
| stats count(*) as hits by countedRule
| sort hits desc
```

#### Temuan pertama yang lucu
Begitu log nyala, ternyata sekitar **70% traffic** ditandai `HostingProviderIPList`, artinya datang dari IP cloud. Setelah ditelusuri pakai User-Agent, dua sumber terbesarnya:
- **Uptime check sisa migrasi** dari cloud provider lama. Ada 5 check yang masih jalan tiap menit dari beberapa negara, padahal monitoring sudah lama pindah ke Uptime Kuma. Selain bikin log ramai, ini juga makan biaya. Langsung dihapus beserta alert policy-nya.
- **Integrasi partner** yang memanggil API dari server cloud. Ini traffic sah, jadi IP-nya dimasukkan ke IP set `partner-allowlist` dan dikecualikan dari rate limit.

Pelajarannya: sebelum menyalakan Block, kenali dulu siapa saja tamu rutin kita.

Blok pertama datang dari **IP reputation list**: scanner internet yang cuma mengakses `/` atau `/ReportServer`. Yang menarik, kolom host-nya berisi IP ALB, bukan domain. Artinya scanner ini menyapu rentang IP AWS secara acak dan sebenarnya gak tahu domain kita.

#### Tes rule SQL injection
Untuk memastikan rule SQLi bekerja, saya kirim request yang mirip serangan ke domain sendiri:
```
curl -s -o /dev/null -w "%{http_code}\n" \
  "https://api.example.com/?id=1%27%20OR%20%271%27%3D%271"
```
Hasilnya 404 dari aplikasi (karena masih Count, request diloloskan), dan di log tercatat `SQLi_QUERYARGUMENTS`. Rule-nya jalan.

### Bagian 2: Notifikasi ke Discord lewat n8n
Dashboard gak ada gunanya kalau gak ada yang lihat. Jadi saya buat alert ke Discord dengan alur:

**CloudWatch Alarm > SNS > Webhook n8n > Discord**

Alarm yang saya pasang (namespace `AWS/WAFV2`):

| Alarm | Metrik | Kondisi |
|---|---|---|
| Lonjakan serangan | `BlockedRequests`, Rule = ALL | Lebih dari 20 dalam 5 menit |
| IP kena rate limit | `BlockedRequests`, Rule = RateLimitRule | Lebih dari 0 dalam 5 menit |
| Pola serangan (selama Count) | `CountedRequests` dikurangi rule yang cuma noise (HostingProvider, AnonymousIP) | Lebih dari 20 dalam 5 menit |

Semua alarm diset **Missing data treatment = not breaching**, supaya kalau gak ada data (alias aman), alarm gak bunyi.

SNS topic dibuat tipe Standard dengan subscription HTTPS ke URL webhook n8n (pakai Basic Auth). Di n8n, node Code-nya kira-kira begini:
```js
const raw = $json.body;
const sns = typeof raw === 'string' ? JSON.parse(raw) : raw;

// SNS minta konfirmasi subscription sekali di awal
if (sns.Type === 'SubscriptionConfirmation') {
  return [{ json: { confirm: true, url: sns.SubscribeURL } }];
}

// Finding GuardDuty (lewat EventBridge > SNS), dipakai di bagian 4
if (sns.Message && sns.Message.includes('"aws.guardduty"')) {
  const d = JSON.parse(sns.Message).detail;
  return [{ json: { confirm: false, content:
    `🛡️ **GuardDuty (sev ${d.severity})**: ${d.title}\n` +
    `Type: \`${d.type}\`\nResource: ${d.resource?.resourceType}\n🕒 ${d.updatedAt}`
  }}];
}

// CloudWatch Alarm
const a = JSON.parse(sns.Message);
const icon = a.NewStateValue === 'ALARM' ? '🚨' : '✅';
return [{ json: { confirm: false,
  content: `${icon} **${a.AlarmName}** → ${a.NewStateValue}\n${a.NewStateReason}\n🕒 ${a.StateChangeTime}`
}}];
```
Setelah itu node **IF** `confirm == true`:
- True: HTTP GET ke `{{$json.url}}` untuk konfirmasi subscription.
- False: HTTP POST ke webhook Discord dengan body `{"content": "{{$json.content}}"}`.

Untuk tes tanpa menunggu serangan beneran:
```
aws cloudwatch set-alarm-state \
  --alarm-name "nama-alarm-kamu" \
  --state-value ALARM \
  --state-reason "Test notifikasi ke Discord"
```
Kalau berhasil, pesan masuk ke channel Discord dalam beberapa detik.

Kalau sudah pakai Grafana, alternatif yang lebih simpel adalah **Grafana Alerting** dengan contact point Discord, tanpa SNS dan n8n. Cerita lengkap soal alert ke Discord lewat n8n ada di post [satu pintu alert ke Discord](/posts/alert-ke-discord-lewat-n8n/).

#### Sempat kepikiran WAF gratisan
Sempat juga saya bandingkan dengan alternatif gratis: ModSecurity + OWASP CRS, Coraza, SafeLine, BunkerWeb, open-appsec, CrowdSec, sampai Cloudflare Free. Tapi biaya AWS WAF di kasus ini cuma sekitar **$14 per bulan** (belum termasuk log): $5 per Web ACL, $1 per rule, dan $0,60 per sejuta request. Kalau self-hosted, butuh minimal 2 EC2 supaya gak jadi titik gagal, nambah satu hop, harus di-maintain, dan kehilangan IP reputation list dari AWS. Jadi keputusannya tetap AWS WAF, dan CrowdSec bisa ditambahkan di level server sebagai pelengkap.

### Bagian 3: Dashboard WAF di Grafana untuk manajemen
Manajemen gak akan buka console AWS, jadi saya buatkan dashboard di Grafana yang sudah ada.

#### Prinsip hemat
- **Pakai panel metrik saja.** API `GetMetricData` kena $0,01 per 1.000 metrik dan gak ada kuota gratisnya, tapi totalnya cuma sekitar $1 per bulan.
- **Hindari panel dari CloudWatch Logs**, karena setiap refresh dihitung $0,005 per GB data yang dipindai. Dashboard yang auto-refresh bisa diam-diam bikin tagihan naik.
- Auto-refresh dimatikan atau 30 menit, period query 1 jam, rentang default 7 hari.

#### IAM role khusus Grafana
Grafana di server saya jalan di EC2 subnet privat. Daripada pakai access key, lebih aman pakai IAM role yang menempel ke EC2.

1. Buat policy `GrafanaCloudWatchMetricsReadOnly`
```
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "ReadCloudWatchMetrics",
      "Effect": "Allow",
      "Action": [
        "cloudwatch:GetMetricData",
        "cloudwatch:ListMetrics",
        "cloudwatch:DescribeAlarmsForMetric",
        "cloudwatch:DescribeAlarms"
      ],
      "Resource": "*"
    },
    {
      "Sid": "RegionList",
      "Effect": "Allow",
      "Action": ["ec2:DescribeRegions"],
      "Resource": "*"
    }
  ]
}
```
Sengaja gak ada izin baca log, supaya Grafana gak bisa (dan gak tergoda) membuat panel log yang mahal.

2. Buat role
````
IAM > Roles > Create role > AWS service > EC2 Role for AWS Systems Manager

Role name : grafana-monitoring-role
Lalu      : Add permissions > Attach policies > GrafanaCloudWatchMetricsReadOnly
````
Pastikan policy-nya ditambahkan sebagai *Permissions policy*, bukan *Permissions boundary* (saya sempat salah di sini).

3. Pasang ke EC2
````
EC2 > pilih instance Grafana > Actions > Security > Modify IAM role > grafana-monitoring-role
````

4. Cek dari dalam server
```
TOKEN=$(curl -s -X PUT "http://169.254.169.254/latest/api/token" -H "X-aws-ec2-metadata-token-ttl-seconds: 60")
curl -s -H "X-aws-ec2-metadata-token: $TOKEN" http://169.254.169.254/latest/meta-data/iam/security-credentials/
```
Jika berhasil akan menampilkan output seperti berikut:
```
grafana-monitoring-role
```
Kalau Grafana jalan di dalam Docker, hop limit IMDS perlu dinaikkan ke 2 (`aws ec2 modify-instance-metadata-options --http-put-response-hop-limit 2`), karena container dihitung satu lompatan jaringan tambahan.

5. Tambah data source
````
Connections > Data sources > CloudWatch

Auth           : AWS SDK Default
Default Region : ap-southeast-3
````
Waktu *Save & test*, metrics berhasil dan logs ditolak (`AccessDeniedException`). Ini memang yang kita mau.

#### Isi dashboard
| Panel | Tipe | Isinya |
|---|---|---|
| Total request | Stat | Allowed + Blocked |
| Serangan diblok | Stat (merah) | `BlockedRequests` |
| Pola serangan terdeteksi | Stat (oranye) | `CountedRequests` tanpa rule noise |
| Traffic per jam | Time series | Lolos (bar) vs diblok (garis) |
| Diblok oleh rule apa | Bar chart | `BlockedRequests` per rule |
| Asal request diblok | Bar chart | 10 negara teratas |
| Asal traffic | Bar chart | 10 negara teratas |
| Konteks | Text | Penjelasan istilah dalam bahasa awam |

Contoh query panel Total request:
```
SUM(SEARCH('{AWS/WAFV2,Region,Rule,WebACL} WebACL="production-waf" Rule="ALL" (MetricName="AllowedRequests" OR MetricName="BlockedRequests")', 'Sum', 3600))
```
Panel **Konteks** ini ternyata yang paling berguna buat manajemen, karena isinya penjelasan seperti "Count artinya dicatat tapi belum diblok".

Awalnya saya pakai panel peta (geomap), tapi tile petanya gak muncul di jaringan kami, jadi diganti bar chart. Kalau mau dibagikan lewat **Share externally** (public dashboard), perlu versi dashboard tanpa template variable, karena public dashboard Grafana belum mendukung variabel dan malah muncul *Internal Server Error*. Ingat juga, link publik bisa dibuka siapa saja dan setiap dibuka Grafana memanggil CloudWatch. Alternatifnya pakai **Snapshot** atau buat akun **Viewer**.

#### Hasil 7 hari pertama
- Sekitar **2 juta** request masuk, sekitar **5 ribu (0,25%)** diblok, hampir semuanya oleh IP reputation list. Ada juga 3 percobaan membuka Swagger dari luar VPN.
- Blok datang bergelombang sampai sekitar 500 per jam di hari-hari tertentu. Ini pola khas scanning otomatis.
- Asal blok terbanyak dari Belgia, Amerika, Prancis, Bulgaria, dan Korea. Traffic asli hampir semuanya dari Indonesia.
- Angka "pola serangan 6 ribu" itu **jumlah kecocokan rule**, bukan jumlah request. Satu request bisa cocok dengan beberapa rule sekaligus.

Rule Count yang hit-nya kecil (Log4J, PROPFIND, Host localhost, EC2MetaDataSSRF, dan sejenisnya) jadi kandidat pertama untuk diubah ke Block. Yang hit-nya besar (`NoUserAgent_HEADER`, `SizeRestrictions_BODY`) dicek dulu endpoint-nya. Jangan kelamaan, karena log WAF cuma disimpan 14 hari.

### Bagian 4: Pelajaran dari insiden peretasan perusahaan lain
Di tengah pekerjaan ini, ada insiden peretasan di sebuah perusahaan SaaS lokal yang cukup besar. Layanannya sampai dimatikan dan infrastrukturnya dibangun ulang. Pertanyaan yang muncul di kantor tentu saja: "Kita aman gak?"

Jawaban jujurnya: **WAF hampir pasti gak akan mencegah serangan jenis itu.** WAF cuma menjaga pintu web. Serangan besar biasanya masuk lewat kredensial yang bocor, akun tanpa MFA, panel admin yang terbuka, atau server yang sudah lama gak di-update.

Prioritas yang saya usulkan:

*Minggu ini*
1. MFA di semua akses: AWS, Google Workspace, Git, CI/CD, Grafana, VPN.
2. Cek kredensial bocor (misalnya Have I Been Pwned untuk domain kantor), hapus atau rotasi access key IAM yang gak dipakai.
3. Tutup panel admin dari internet. Audit Security Group yang membuka `0.0.0.0/0`.
4. Aktifkan GuardDuty.

*Bulan ini*
5. Backup yang gak bisa dihapus penyerang (AWS Backup Vault Lock atau simpan di akun terpisah).
6. Update server yang OS atau versi software-nya sudah EOL.
7. Least privilege: kurangi akun bersama, batasi akses partner, simpan secret di Vault.

*Jangka menengah*
8. Infrastruktur pakai Terraform supaya bisa dibangun ulang dengan cepat.
9. Wazuh untuk memantau di dalam server.
10. Rencana respons insiden.

Kalimat yang saya pakai ke manajemen:
> WAF melindungi dari serangan lewat web. Untuk insiden seperti itu, yang kita perkuat adalah akses (MFA, VPN), deteksi (GuardDuty, Wazuh), dan kemampuan pulih (backup terpisah, Terraform, DRC).

### Bagian 5: GuardDuty, petugas yang nonton CCTV
GuardDuty membaca CloudTrail, log jaringan (VPC Flow Logs), dan DNS, lalu memberi peringatan kalau ada yang mencurigakan. Contohnya credential dipakai dari luar AWS, server menghubungi alamat malware, atau ada yang mencoba mematikan CloudTrail. Kita gak perlu pasang agent apa pun untuk fitur dasarnya.

#### Aktivasi
````
GuardDuty > Get started > Enable all GuardDuty features
````
Ada free trial 30 hari per region, jadi manfaatkan untuk lihat estimasi biayanya di menu **Usage**.

Protection plan yang saya pilih:

| Plan | Status | Alasan |
|---|---|---|
| Foundational, S3, EKS Audit Log, RDS Login, Lambda | On | Dasar, murah |
| RDS Data Activity Monitoring | On | Pantau biaya di hari ke-7 dan ke-25 trial |
| Malware Protection for EC2 | On | Scan disk EC2 kalau ada finding mencurigakan |
| Runtime Monitoring | Off | Butuh agent, biaya per vCPU, tumpang tindih dengan Wazuh |
| AI Protection | Off | Cuma untuk Bedrock/SageMaker, gak dipakai |
| Malware Protection for S3 | Nanti | Gak termasuk trial |

Lalu ubah frekuensi export finding:
````
GuardDuty > Settings > Findings export options > 15 minutes
````

#### Finding penting ke Discord
Buat EventBridge rule untuk finding dengan severity 7 ke atas (High), targetnya SNS topic yang sama dengan alarm WAF tadi:
```
{
  "source": ["aws.guardduty"],
  "detail-type": ["GuardDuty Finding"],
  "detail": { "severity": [{ "numeric": [">=", 7] }] }
}
```
Node Code n8n di bagian 2 sudah menangani format pesan GuardDuty, jadi gak perlu workflow baru.

#### Finding ke Grafana
Supaya jumlah finding kelihatan di dashboard tanpa panel log yang mahal:
1. Buat log group `/aws/events/guardduty` (retention 90 hari).
2. Buat EventBridge rule kedua tanpa filter severity, targetnya log group tersebut.
3. Buat metric filter di log group itu (namespace `Security/GuardDuty`, value 1):
```
{ $.detail.severity >= 7 }                                 > HighFindings
{ ($.detail.severity >= 4) && ($.detail.severity < 7) }    > MediumFindings
{ $.detail.severity < 4 }                                  > LowFindings
```
Hasilnya jadi metrik biasa yang bisa dipakai di panel Stat Grafana. Kalau mau tabel finding terbaru, tambahkan izin baca log ke role Grafana tapi **dibatasi hanya ke log group ini** (`arn:aws:logs:<region>:<account-id>:log-group:/aws/events/guardduty:*`).

#### Membersihkan sample finding
Saya sempat menekan tombol **Generate sample findings** dan langsung muncul 454 finding palsu (jangan ditiru). Finding gak bisa dihapus, cuma bisa di-archive. Filter `sample` juga gak bisa dipakai di API, jadi saya pakai `jq`:
```
REGION=ap-southeast-3
DETECTOR=$(aws guardduty list-detectors --region $REGION --query 'DetectorIds[0]' --output text)

aws guardduty list-findings --region $REGION --detector-id $DETECTOR \
  --finding-criteria '{"Criterion":{"service.archived":{"Eq":["false"]}}}' \
  --query 'FindingIds' --output text | tr '\t' '\n' | grep -v '^$' > ids.txt

> sample_ids.txt
xargs -n 50 < ids.txt | while read -r batch; do
  aws guardduty get-findings --region $REGION --detector-id $DETECTOR \
    --finding-ids $batch --output json \
  | jq -r '.Findings[]
      | select((.Title | startswith("[SAMPLE]"))
            or ((.Service.AdditionalInfo.Value // "") | test("\"sample\"\\s*:\\s*true")))
      | .Id' >> sample_ids.txt
done
echo "Sample: $(wc -l < sample_ids.txt)"

xargs -n 50 aws guardduty archive-findings --region $REGION \
  --detector-id $DETECTOR --finding-ids < sample_ids.txt
```
Untuk tes berikutnya, cukup buat satu jenis sample:
```
aws guardduty create-sample-findings --region $REGION --detector-id $DETECTOR \
  --finding-types "UnauthorizedAccess:EC2/SSHBruteForce"
```

### Bagian 6: CloudTrail, CCTV dan buku tamu
CloudTrail mencatat semua aktivitas di akun AWS: **siapa, melakukan apa, kapan, dari mana**. Tanpa trail pun, menu **Event history** sudah menyimpan 90 hari terakhir secara gratis. Tapi untuk simpan lebih lama dan bisa membuktikan log-nya gak diutak-atik, kita perlu membuat **trail** ke S3. Salinan pertama management events ke S3 gratis, kita cuma bayar penyimpanan S3-nya.

#### Membuat trail
````
CloudTrail > Trails > Create trail

Trail name          : prod-trail
S3 bucket           : baru, misalnya cloudtrail-prod-<account-id>
SSE-KMS             : Off
Log file validation : Enabled
SNS / CloudWatch    : Off
Management events   : Read + Write
Data / Insights     : Off
````
Trail yang dibuat dari console otomatis berlaku untuk semua region. **Log file validation** penting, karena dengan itu kita bisa membuktikan file log gak diubah setelah ditulis.

Setelah itu rapikan bucket-nya:
- Bucket Versioning: Enable
- Lifecycle: pindah ke Glacier Flexible Retrieval setelah 90 hari, hapus setelah 365 hari (sesuaikan dengan kebutuhan compliance), versi lama dihapus setelah 30 hari
- Block all public access: On

Cek folder `AWSLogs/<account-id>/CloudTrail/` di bucket, kalau sudah ada file `.json.gz` berarti trail-nya jalan.

#### Belajar membaca event
Dua event pertama yang saya buka ternyata langsung memberi pelajaran.

**Event 1: `ssm:SendCommand` dari sebuah IAM user**
Ada aplikasi internal yang menjalankan perintah shell ke server lewat SSM, pakai IAM **user** dengan access key permanen. Aktivitasnya sah, tapi **berisiko tinggi**: kalau key itu bocor, penyerang bisa menjalankan perintah apa saja di server. Perbaikannya:
1. Kunci key ke IP tertentu (`aws:SourceIp`).
2. Batasi `ssm:SendCommand` hanya ke instance yang memang perlu.
3. Ganti access key dengan IAM role.
4. Simpan output Run Command ke CloudWatch atau S3.

Perintah untuk mengecek user seperti ini:
```
aws iam list-access-keys --user-name <nama-user>
aws iam get-access-key-last-used --access-key-id <key-id>
aws iam list-attached-user-policies --user-name <nama-user>
aws iam list-user-policies --user-name <nama-user>
```

**Event 2: `UpdateInstanceInformation` dari role EC2**
Ini cuma heartbeat SSM Agent, normal. Yang menarik, source IP-nya sama dengan event 1. Ternyata itu IP **NAT Gateway**, jadi semua server di subnet privat keluar lewat IP yang sama. Kalau melihat IP di CloudTrail, jangan langsung menyimpulkan itu satu server.

#### Event yang perlu diperhatikan
| Event | Kenapa |
|---|---|
| `ConsoleLogin` | Siapa login, dari mana, pakai MFA atau gak |
| `CreateAccessKey`, `CreateUser`, `AttachUserPolicy`, `PutUserPolicy` | Penyerang suka bikin "pintu belakang" |
| `AuthorizeSecurityGroupIngress` | Ada port yang dibuka ke internet |
| `StopLogging`, `DeleteTrail`, `UpdateDetector` | Ada yang mencoba mematikan CloudTrail atau GuardDuty |
| `SendCommand`, `StartSession` | Ada yang menjalankan perintah atau masuk ke server |
| `DeleteDBInstance`, `DeleteBucket`, `DeleteSnapshot` | Data atau backup dihapus |

Event rutin seperti `Describe*`, `Get*`, `List*`, `AssumeRole`, dan `UpdateInstanceInformation` bisa diabaikan. Di Event history, pakai filter **Read-only = false** supaya yang tampil cuma aktivitas yang mengubah sesuatu.

#### Jadi bedanya CloudTrail dan GuardDuty?
- **CloudTrail** mencatat. Dia gak menilai apakah aktivitas itu berbahaya. Gunanya untuk investigasi dan audit.
- **GuardDuty** mendeteksi. Dia membaca catatan CloudTrail (dan lainnya) lalu memberi peringatan.
- Keduanya **gak memblokir** apa pun. GuardDuty memberi tahu ada masalah, CloudTrail dipakai untuk melihat apa saja yang sudah terjadi.

| Lapisan | Alat | Fungsi |
|---|---|---|
| Pintu depan aplikasi | WAF | Mencegah serangan lewat web |
| Aktivitas akun AWS | CloudTrail | Mencatat |
| Ancaman di AWS | GuardDuty | Mendeteksi |
| Di dalam server | Wazuh (rencana) | Memantau login, file, proses |

### Bagian 7: Demo GuardDuty ke manajemen
Supaya manajemen paham kenapa GuardDuty perlu, saya siapkan demo berupa "cerita satu serangan". Perintah ini dijalankan di CloudShell dan cuma membuat finding **simulasi**:
```
aws guardduty create-sample-findings --region $REGION --detector-id $DETECTOR \
  --finding-types \
  "UnauthorizedAccess:IAMUser/InstanceCredentialExfiltration.OutsideAWS" \
  "Recon:IAMUser/MaliciousIPCaller" \
  "Exfiltration:S3/AnomalousBehavior" \
  "Stealth:IAMUser/CloudTrailLoggingDisabled"
```
Alur ceritanya:
1. **Credential dicuri**: credential milik server dipakai dari luar AWS (High).
2. **Akun diintip**: penyerang memetakan isi akun dari IP jahat (Medium).
3. **Data diambil**: pola akses S3 yang gak wajar (High).
4. **Jejak dihapus**: CloudTrail dimatikan (Low kalau berdiri sendiri, tapi jadi sinyal kuat kalau muncul bersama tiga lainnya).

Urutan demonya: jalankan perintah secara live, tunggu notifikasi masuk ke Discord, buka satu finding, tunjukkan event aslinya di CloudTrail, lalu tutup dengan dashboard WAF di Grafana. Bilang dari awal bahwa ini simulasi, dan archive semua finding setelah demo selesai.

Kalau mau finding asli (bukan sample), buat EC2 sementara yang kecil, lalu jalankan:
```
dig guarddutyc2activityb.com
```
Domain itu memang disediakan AWS untuk tes. Dalam 15 sampai 30 menit akan muncul finding `Backdoor:EC2/C&CActivity.B!DNS`. Jangan dijalankan di server production, dan terminate instance-nya setelah selesai.

Kalimat penutup yang saya pakai:
> Keempat kejadian ini adalah simulasi satu serangan dari awal sampai akhir. GuardDuty mendeteksi setiap tahapnya secara otomatis dan mengirim notifikasi ke tim. CloudTrail menyimpan rekamannya untuk investigasi. Tapi keduanya gak mencegah. Pencegahan tetap dari MFA, pembatasan akses, dan kewaspadaan terhadap phishing.

### Penutup
Yang saya dapat dari sebulan ini:
- Nyalakan log dulu, baru ambil keputusan. Tanpa log, saya gak akan tahu 70% traffic ternyata uptime check yang sudah gak dipakai.
- Rule baru selalu mulai dari Count, baru Block setelah yakin.
- WAF, GuardDuty, dan CloudTrail saling melengkapi, tapi gak ada yang menggantikan MFA, least privilege, dan backup yang terpisah.
- Dashboard untuk manajemen harus pakai bahasa manusia. Panel penjelasan istilah itu justru paling sering dibaca.

Daftar pekerjaan yang masih jalan: mengubah rule Count yang aman ke Block, alarm dan metrik GuardDuty di Grafana, trail di akun dev, merapikan IAM user yang pakai access key permanen, MFA di semua akses, dan backup terpisah.

Voila, sekarang kalau ditanya "firewall kita pakai apa?", jawabannya sudah lebih dari satu kata.

Sekian, semoga membantu.

### Referensi
- [AWS WAF: Managed rule groups](https://docs.aws.amazon.com/waf/latest/developerguide/aws-managed-rule-groups-list.html)
- [AWS WAF: Logging web ACL traffic](https://docs.aws.amazon.com/waf/latest/developerguide/logging.html)
- [Amazon GuardDuty: Finding types](https://docs.aws.amazon.com/guardduty/latest/ug/guardduty_finding-types-active.html)
- [Amazon GuardDuty: Sample findings](https://docs.aws.amazon.com/guardduty/latest/ug/sample_findings.html)
- [AWS CloudTrail: Creating a trail](https://docs.aws.amazon.com/awscloudtrail/latest/userguide/cloudtrail-create-a-trail-using-the-console-first-time.html)
- [Grafana: CloudWatch data source](https://grafana.com/docs/grafana/latest/datasources/aws-cloudwatch/)
