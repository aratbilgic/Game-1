# AETHER LEAP — Game Design Document (5-Hour Game Jam)

## 1. Konsept
**Aether Leap**, akışkan hareket hissine odaklanan 2D atmosferik bir parkur (precision platformer) oyunudur. Oyuncu, koyu ve sessiz bir boşlukta asılı kalan enerji kürelerini kullanarak (Ori tarzı **Bash** mekaniği) yerçekimine meydan okur ve kesintisiz bir ritimle hedefe ulaşır.

## 2. Çekirdek Oyun Döngüsü
Koş → Zıpla / Duvar Sekmesi / Dash → Enerji Küresine Yaklaş → **Bash** (Zamanı yavaşlat, nişan al, fırlat) → İvmeyi koruyarak bir sonraki platforma geç → Checkpoint / Bitiş.

## 3. Kontroller
| Eylem | Tuşlar |
|---|---|
| Hareket | `A / D` veya `← / →` |
| Zıplama (Değişken Yükseklik) | `Space`, `W` veya `↑` |
| Yatay Dash | `Shift` |
| Bash (Nişan Al ve Fırlat) | `E` veya `Sol Tık` (Basılı tut & bırak) |
| Bash Yönü | Fare veya `WASD` / Yön Tuşları |
| Parkuru Sıfırla | `R` |

## 4. Çekirdek Hareket & His (Game Feel)
- **Değişken Zıplama:** Tuş erken bırakıldığında yükseliş ivmesi kesilir; kısa ve hassas zıplamalar yapılabilir.
- **Coyote Time (120 ms) & Jump Buffer (120 ms):** Platform kenarlarından geç zıplamaları ve yere inmeden hemen önce basılan zıplamaları affeder.
- **AABB Çarpışma + Köşe Toleransı:** X ve Y eksenleri ayrı çözülür; zıplarken platform köşelerine takılmayı önleyen yumuşak kenar kaydırma uygulanır.
- **Duvar Etkileşimi:** Duvara yaslanınca kontrollü yavaş kayma (*wall-slide*) ve zıt yöne güçlü sekme (*wall-jump*).
- **Yatay Dash:** Kısa süreli yerçekimsiz yüksek hızlı yatay atılım. Hava dash hakkı yere değince veya **Bash** yapınca yenilenir.
- **İmza Mekanik — Bash:**
  - Kürenin etkileşim alanına girildiğinde belirgin turkuaz halka belirir.
  - `E` veya `Sol Tık` basılı tutulduğunda zaman **0.08x** hıza yavaşlar (*bullet-time*) ve yön oku çıkar.
  - Bırakıldığında **40 ms hit-stop**, hafif ekran sarsıntısı ve şok dalgası halkasıyla oyuncu ok yönüne fırlatılır; küre ters yöne savrulup **2.5 saniye** sonra eski yerinde yeniden doğar.

## 5. Test Parkuru Akışı (30–45 sn)
1. **Normal Zıplama Boşluğu:** Temel koşu ve değişken zıplama alıştırması (`SPACE`).
2. **Duvar Zıplama Bacası:** İki dikey duvar arasında ritmik *wall-slide* ve *wall-jump* tırmanışı.
3. **Dash Boşluğu:** Normal zıplamanın yetmediği geniş boşluk (`SHIFT`).
4. **Tekli Bash:** Havada asılı ilk enerji küresiyle boşluk aşma (`E / SOL TIK`).
5. **İkili Bash Zinciri:** Arka arkaya iki küre kullanarak yere değmeden büyük uçurumu geçme.
6. **Bitiş Noktası:** Parlayan hedef sütunu, süre özeti ve tek tuşla (`R`) yeniden deneme.

## 6. Görsel & Teknik Kapsam (Faz 1 — Prototip)
- **Görsel Dil:** Koyu lacivert arka plan, yüksek kontrastlı koyu gri/siyah platformlar, ince turkuaz kenar çizgileri, squash & stretch animasyonlu minimal beyaz karakter, parlayan cyan enerji küreleri.
- **Teknik Mimari:** Sıfır dış bağımlılık, saf HTML5 Canvas + CSS + klasik `<script>` etiketleriyle `window.Game` mimarisi (`file://` ve GitHub Pages uyumlu), sabit zaman adımlı (`1/120s`, `dt <= 0.05s`) DPR uyumlu tam ekran döngü.
