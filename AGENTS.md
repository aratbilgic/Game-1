# Aether Leap — proje rehberi

## Stüdyo iş akışı

- Her görevde yalnızca ilgili 1–2 rolü etkinleştir. Sadece görevle ilgili dosya ve işlevleri oku.
- Küçük ve orta değişiklikleri doğrudan uygula. Yalnızca mimari değişiklik veya silme işlemi öncesinde onay iste.
- Her değişiklikten sonra etkin roller ilgili QA kontrollerini yapar. Kısaca neyin test edildiğini, sonucu ve varsa test edilemeyenleri bildir.

| Rol | Sorumluluk |
| --- | --- |
| Yönetmen (Tasarım) | Özelliği en küçük oynanabilir parçalara böl. Görev kapsamı dışına çıkma. |
| Oynanış Programcısı | Fizik, kontroller, düşmanlar ve mekanikleri modüler geliştir. Çalışan mekanikleri koru. |
| Arayüz & Sistemler | Menü, HUD, ses tetikleyicileri, kayıt, derleme ve yayın ayarlarını yönet. |
| Görsel & Ses | `assets/` klasör düzenini koru. Eksik görsel efektleri, sesleri ve parçacıkları listele. |
| QA / Test | Her oyun değişikliğinden sonra konsol hatalarını, kenar durumlarını ve etkilenen oynanışı kontrol et. |

### Game Studios görev seçimi

- Her görevde en yakın satırdan **bir uzman ve bir iş akışı** seç. `/` ile ayrılan adlar alternatiftir. İkinci uzmanı veya iş akışını yalnızca ayrı bir ihtiyaç varsa ekle. Basit sorular ve tek satırlık düzeltmeler için ek dosya okuma.
- Kaynak dizin `C:/GameJam/Claude-Code-Game-Studios/.claude/` (Game Studios bağlantısı). Yalnızca seçilen `agents/<uzman>.md` ve `skills/<iş-akışı>/SKILL.md` dosyalarını gerektiğinde oku. Aynı görevde değişmeyen tanımları yeniden okuma.
- Bunlar rol ve yöntem rehberleridir. Otomatik alt ajan başlatma. Ekip akışlarında yalnızca seçilen rolün ilgili adımlarını uygula. Tüm kataloğu, motor şablonlarını veya depo ağacını tarama. Kaynak erişilemezse yukarıdaki yerel rollerle devam et ve bunu kısaca bildir.

| Görev | Uzman | İş akışı | İlk bakılacak yer |
| --- | --- | --- | --- |
| Özellik tasarımı ve kapsam | `game-designer` | `quick-design` / `scope-check` | İlgili mekanik ve mevcut kurallar |
| Hareket, pogo, dash, duvar | `gameplay-programmer` | `balance-check` / `code-review` | `player.js`, gerekirse `input.js` veya `config.js` |
| Saldırı, düşman, boss | `gameplay-programmer` / `ai-programmer` | `team-combat` | `player.js` / `encounters.js` |
| Parkur, checkpoint, tehlike | `level-designer` | `team-level` | `level.js` |
| Ruh animasyonu, paralaks, efekt | `technical-artist` | `team-polish` / `asset-audit` | `renderer.js`, `particles.js`, ilgili görsel |
| Müzik, ses ve tetikleyiciler | `sound-designer` | `team-audio` | `audio.js`, ilgili `main.js` callback'i |
| Menü, HUD, kayıt | `ui-programmer` | `team-ui` / `code-review` | İlgili HTML/CSS, `renderer.js` veya `main.js` |
| FPS ve kamera akıcılığı | `performance-analyst` | `perf-profile` | Ölçümde yavaşlayan çizim veya güncelleme işlevi |
| Hata ve regresyon testi | `qa-tester` | `bug-triage` / `smoke-check` | Hatayı üreten en kısa oyun adımı |
| GitHub Pages ve yayın | `release-manager` | `release-checklist` | `index.html`, Git farkı ve yayın yolu |

Tablo dışındaki görevlerde yalnızca ihtiyaç duyulan tanımı adıyla ara. Web, Canvas 2D ve saf JS kurallarını koru. Aşağıdaki doğrulama adımlarından etkilenenleri uygula. Sonuçta değişiklik, dosyalar ve test sonucunu kısaca bildir. Açık talep olmadan commit veya push yapma.

## Çalıştırma ve teknik yapı

Bu proje, atmosferik bir 2D parkur/aksiyon oyunudur. Saf JavaScript, HTML5 Canvas 2D, CSS ve Web Audio API kullanır. Paket yöneticisi, harici bağımlılık, derleme adımı veya test çatısı yoktur. `index.html` doğrudan tarayıcıda açılabilir; geliştirmede herhangi bir statik HTTP sunucusuyla da sunulabilir. Dizin yapısı GitHub Pages üzerinde statik sunuma uygundur.

Dosyalar IIFE içinde tanımlanır ve ortak `window.Game` ad alanını kullanır. ES modülü veya bundler varsaymayın. `index.html` içindeki yükleme sırası önemlidir:

`config → input → audio → particles → camera → level → encounters → player → slashVfx → renderer → main`

## Dosyaların sorumlulukları

| Dosya | Sorumluluk |
| --- | --- |
| `index.html` | Canvas, başlangıç/bitiş ekranları, mola menüsü, ses düğmesi ve script sırası. |
| `style.css` | Tam ekran yerleşim ve HTML arayüzünün görünümü. |
| `src/config.js` | Fizik, hareket, Bash, kamera ve renk ayarları (`Game.Config`). |
| `src/input.js` | Klavye/fare durumu, basma/bırakma olaylarını fizik adımına kadar saklama, odak kaybında giriş temizliği. |
| `src/main.js` | Nesnelerin kurulumu, `title/playing/completed` durumları, oyun döngüsü, ses callback'leri, checkpoint, yeniden doğma ve sonuç ekranı. |
| `src/encounters.js` | `Level` prototipine düşman, mermi, bölüm sonu karşılaşması ve gizli nesne yönetimini ekler. Hareketli düşmanlar ve bitkisel dikenler `renderer.js` içinde çizilir. |
| `src/player.js` | Hareket ve saldırı durumları, çift zıplama, duvar ve kenar tutunması, zincir hız bonusu, dash, Bash, çarpışma ve saldırı hitbox'ları. |
| `src/level.js` | Elle tanımlanmış parkur, bölge/palet verileri, platformlar, kristaller, pogo küreleri, checkpoint ve hedef; saldırı isabetlerinin çözümü. |
| `src/slashVfx.js` | 18 karelik `assets/player/slash_water.png` ile normal, ağır, dash ve dönen su kesikleri. |
| `src/renderer.js` | DPR uyumlu çizim, parallax/atmosfer, HUD, efektler ve karakter animasyonu. Varsayılan `USE_PROCEDURAL_SPIRIT = true`; karakterde IK ve Verlet zincirleri kullanılır. |
| `src/camera.js` | Yumuşak takip, deadzone, önden bakış, zoom, sınırlar ve ekran sarsıntısı; ekran/dünya koordinat dönüşümü. |
| `src/particles.js` | Parçacıklar, halkalar, toz ve hareket izleri. |
| `src/audio.js` | Bölge ve bitiş müzikleri, prosedürel ambiyans ve efektler, bullet-time filtresi ve ses açma/kapatma. Ses ilk kullanıcı etkileşiminde başlatılır. |
| `assets/player/` | Alternatif sprite çizimi için `idle.png`, `run.png`, `jump.png`; `_backup/` içindeki mevcut görsel yedekleri de sürümlenir. |
| `GDD.md` | İlk prototipin tasarım belgesi. Güncel mekanikler ve parkur için kaynak kodu esas alın. |

## Döngü ve veri akışı

- `requestAnimationFrame` ile çizim yapılır. Fizik accumulator üzerinden sabit `1/120 s` adımla ilerler; kare süresi `0.05 s` ile sınırlanır.
- Girişlerin tek seferlik bayrakları fizik tarafından işlendiğinde tüketilir. Bu davranışı yüksek yenileme hızında ve yavaş zamanda koruyun.
- Bash nişanı gerçek zamanla, simülasyon Bash sırasında `0.08x` hızla ilerler. Hit-stop ve yeniden doğma geçişleri `main.js` tarafından yönetilir.
- Oyuncu çarpışması X/Y eksenlerinde ayrı AABB çözümü, köşe toleransı ve zemin yoklaması kullanır. Kristaller kırılana kadar katıdır.
- `main.js` içindeki callback'ler hareket/saldırı olaylarını ses ve efektlere bağlar; `level.checkAttackHits` saldırıların kristal/pogo hedeflerine isabetini işler.
- Düşme sayısı ve koşu süresi sonuç ekranına taşınır. En iyi süre `localStorage` içindeki `aether_leap_best_time` anahtarında saklanır; depolama hataları tolere edilir.

## Güncel mekanikler ve kontroller

| Eylem | Giriş / davranış |
| --- | --- |
| Hareket | `A/D` veya sol/sağ ok. Sürekli koşuda yaklaşık `0.6 s` sonra dört ayaklı koşu animasyonuna geçilir. |
| Zıplama | `Space`, `W` veya yukarı ok; erken bırakma yüksekliği kısaltır. Havada ikinci zıplama vardır. Coyote time ve jump buffer `120 ms`. |
| Duvar | Duvara tutunma/kayma ve zıplamayla karşı yöne sekme; sekme sonrası hava kontrolü kademeli geri gelir. |
| Dash | `Shift`; kısa yatay atılım. Yere basma ve uygun hava etkileşimleri dash hakkını yeniler. |
| Hafif saldırı | Sol tık, `J` veya `X` yerde üçlü kombo, havada kesik, dash sırasında atılma kesiği yapar. Yukarı + `J/X` yukarı keser. |
| Pogo | Havada yeşil çekirdeğe sol tıkla vurunca otomatik sekme, takla ve turkuaz patlama tetiklenir. Aşağı + saldırı da pogo yapar. Sekme dash ve çift zıplamayı yeniler. |
| Hızlı düşüş | Düşerken `S` veya aşağı ok. |
| Mola | `Esc` veya duraklatma düğmesi. Ses, en iyi koşunun izi ve dinamik efektler menüden yönetilir. |
| Dönen saldırı | Sol tık veya `J/X` ile hafif saldırı başlar. 0,64 sn basılı tutunca kuyruk uzayıp dikenlenir. Bırakınca üç vuruşlu Kasırga (`spin`) başlar. |
| Ağır saldırı | Sağ tık veya `K` tuşunu 0,96 sn basılı tutup bırak. Erken bırakmak şarjı iptal eder. Ağır kesik (`heavy`) ve Kasırga mühürleri kırar. |
| Bash | Uygun küre yakınında `E` veya sol tık basılı tutma; fare/WASD/oklarla nişan, bırakınca fırlatma. Sol tık, uygun Bash hedefi yokken saldırı işlevi görür. |
| Yeniden başlatma | `R` tüm parkuru sıfırlar; bitiş ekranındaki düğme de yeni koşu başlatır. |
| Ses / başlatma | `M` veya ses düğmesi; başlık ekranında `Enter`, `Space` veya BAŞLA. |

Parkur Rüzgarın Uyanışı ile Zirve Sunakı arasında 10 bölgeden oluşur. 11 mühür, 44 pogo çekirdeği, 48 checkpoint ve 24 diken alanı vardır. Hareketli çimler, kuşlar, kor eğitimi, iki ara muhafız ve Zirve Bekçisi için kaynak `src/level.js` ve `src/encounters.js` dosyalarıdır.

## Ruh karakteri ve vuruş tepkileri

- `src/renderer.js` uzun kulaklı, koyu gözlü ruhu mavi-beyaz ışımayla çizer. Baş ve kulaklar birlikte eğilir. Kulak ve kuyruk hareketi kare süresine göre hesaplanır.
- v72’de ağır kesik yatay, yukarı veya aşağı yönelir. Dash kesiği tıklama konumunda söner. Kasırga su izi, dikenli kuyruğun açı ve yönünü paylaşır. Gövde ve dikenler suyun önünde çizilir. Düşük efekt modunda ikinci iz kapanır. Üç vuruşu ve şarj süresini `player.js` yönetir.
- Web Audio, `assets/audio/sfx/` altındaki efektleri yükler. Normal kombo `slash_cut.wav` dosyasını üç farklı perdede çalar. Dosya yüklenemezse sentez kullanılır.

## Müzik

- Bölge paletleri 0–3 sırasıyla `Adventure11.wav`, `Adventure4.wav`, `Adventure6.wav` ve `Adventure10.wav` kullanır. Bitiş teması `Adventure2.wav` dosyasıdır.
- Aynı anda tek tema döngüde çalar. Geçişte önceki parça 0,45 sn içinde kısılır, yenisi 1,1 sn içinde kendi ses seviyesine yükselir. WAV testi için HTTP sunucusu kullanın. Doğrudan dosyadan açılışta veya ilk tema yüklenemezse prosedürel müzik devreye girer.

## Mağara görselleri

- `src/renderer.js`, `assets/bg_far_cave.png` (X/Y 0.15/0.10) ve saydam `assets/bg_mid_silhouettes.png` (0.38/0.35) katmanlarını yatayda aynalayarak tekrarlar. Aralarında sis, oyun düzleminin arkasında sporlar ve ekran kenarlarında hafif karartma bulunur.
- `assets/tex_stone_crystal.png`, platform ve duvarlarda dünya koordinatlarına sabit `createPattern` ile 0.4 ölçekte çizilir. Koyu kontur ve turkuaz üst kenar yürünebilir yüzeyleri belirginleştirir. Görseller hazır olana kadar veya yüklenemezse mevcut prosedürel çizimler kullanılır.

## GitHub Pages

- Yayın yolu `/Game-1/`. Kaynakları belgeye göre göreli tutun. JS veya CSS değiştiğinde `index.html` içindeki tüm script ve stil bağlantılarının ortak `?v=` değerini birlikte artırın.
- Eksik ya da uyumsuz modüllerde başlangıç düğmesi yeniden yükleme sunar. Ses başlatılamazsa oyun sessiz sürer. Yerleşik diyalog desteği yoksa mola menüsü sayfa içinde açılır.

## Güncel arayüz ve oynanış

- Antigravity sürümündeki rüzgâr/alev geçişi, Alev Kanatları, Katon, Kor Tapınağı (F), saldırı animasyonları, zincir, gizli töz ve Zirve Bekçisi korunur. Arayüz fizik ve isabet verilerine yazmaz.
- Karanlık, kutusuz menüler HTML/CSS üzerindedir. `main.js` aynı diyalogda mola, kontroller ve ayarları yönetir. ↑/↓ seçer, Enter/Space onaylar, Esc bir katman geri döner.
- `renderer.js` ruh çubuğunu rüzgârda atılma hakkı ve bekleme süresinden, alevde uçuş yakıtından okur. Ayrı can puanı yoktur. Düşüş kararması mevcut yeniden doğma süresini kullanır.
- `audio.js` içindeki `playMenu` mola sırasında da çalışan kısa Web Audio efektleridir. Ana sessiz ayarını izler.

## Değişiklik ve doğrulama

- Mevcut IIFE/prototype ve iki boşluk girinti stilini izleyin. Ayarları mümkün olduğunca `config.js`, parkur verilerini `level.js` içinde tutun.
- Simülasyon ile çizimin sorumluluklarını koruyun; görsel karakterin boyutu ile fizik hitbox'ını karıştırmayın.
- Kaynak/görsel yolları göreli kalmalı. Mevcut `?v=` sorguları önbellek sürümleridir; değişiklik sonrası eski önbelleği dikkate alın.
- Hızlı sözdizimi kontrolü: PowerShell'de `Get-ChildItem src/*.js | ForEach-Object { node --check $_.FullName }` (Node.js varsa; oyunun çalışma bağımlılığı değildir).
- Davranış değişikliklerinde tarayıcı konsolunu kontrol edin; başlatma, hareket/çift zıplama, duvar sekmesi, dash, kombo/şarj saldırıları, pogo, kristal/mühür kırma, checkpoint sonrası düşme, `R`, bitiş/rekor, ses ve pencere boyutlandırmayı ilgili kapsamda deneyin.
- Bash, çevre etkileşimleri ve düşmanları ilgili parkur bölgesinde doğrulayın. Statik sunum ve doğrudan dosyadan açılma uyumluluğunu koruyun.
