# WA Sound Sticker Tool — WhatsApp Sound Sticker Pack Maker

一個本地運行嘅 WhatsApp 有聲動態貼圖包製作工具。支援直接貼上 YouTube 連結下載、上傳本地影片，或者匯入舊有貼圖包進行二次編輯，並自動轉檔為符合 WhatsApp 規格限制嘅動態 WebP 貼圖及 `.opus` 音訊，打包匯出為 `.zip` 檔案。

## ✨ 主要功能

- **多種素材來源**：支援貼上 YouTube 連結自動下載、上傳本地影片（MP4 / MOV / WebM / MKV / AVI / M4V / TS / FLV），或匯入之前匯出嘅貼圖包 `.zip` 繼續編輯。
- **時間軸剪輯**：流暢拖動進度條揀選片段（每段上限 10 秒），支援聲畫同步微調（`-2.0s` 至 `+2.0s`）及即時區間試播預覽。
- **1:1 自由裁切**：畫面內置可拖動及縮放嘅 1:1 裁切框與遮罩，所見即所得。
- **自動符合 WhatsApp 規格**：
  - 自動將片段轉為 `512x512` 動態 WebP，並透過多段畫質與 FPS 階梯壓縮確保檔案嚴格 **≤ 500 KB**。
  - 獨立抽取並轉碼為單聲道 48kHz `.opus` 音訊檔。
  - 自動由首張貼圖生成 `96x96` 且 **≤ 50 KB** 嘅 `tray.png` 托盤圖示。
- **工作區清理**：介面提供一鍵清除 `temp/` 暫存檔及 `output/` 匯出檔案功能。

---

## 🛠️ 安裝步驟

### 1. 系統前置需求
請先確保電腦已安裝以下環境與工具，並已加入系統 `PATH`：
- **Python 3.10+**
- **FFmpeg & FFprobe**（用於影片轉檔、裁切、WebP 壓縮及 Opus 音訊抽取）
- **Node.js**（`yt-dlp` 解析部分 YouTube 影片串流時需要用到 JS runtime）

> **安裝提示（Windows / macOS）：**
> - **Windows (Winget)**：`winget install Python.Python.3.12 Gyan.FFmpeg OpenJS.NodeJS`
> - **macOS (Homebrew)**：`brew install python ffmpeg node`

### 2. 打開終端機並進入專案資料夾

#### Windows 用戶（使用 CMD 命令提示字元）
1. 按鍵盤 `Win + R`，輸入 `cmd` 後按 `Enter` 打開黑色嘅命令提示字元視窗。
   *(小技巧：你亦可以直接打開存放呢個專案嘅資料夾，在頂部「網址列」輸入 `cmd` 再按 `Enter`，就會直接喺該資料夾路徑打開終端機，可以跳過下面 `cd` 步驟。)*
2. 如果係手動打開 CMD，請用 `cd` 指令切換去專案資料夾（假設資料夾放喺桌面 `Desktop\wa-ssm`）：
   ```cmd
   cd /d C:\Users\你的使用者名稱\Desktop\wa-ssm
   ```
   *(註：如果專案放喺 D 槽或其他磁碟機，加上 `/d` 參數先可以跨磁碟機切換路徑。)*

#### macOS / Linux 用戶（使用 Terminal 終端機）
1. 按 `Command + Space` 搜尋 `Terminal` 並打開。
2. 輸入 `cd `（注意 `cd` 後面有個空格），然後直接將專案資料夾拖入 Terminal 視窗，再按 `Enter` 即可進入該資料夾：
   ```bash
   cd /Users/你的使用者名稱/Desktop/wa-ssm
   ```

### 3. 建立虛擬環境並安裝 Python 依賴套件
進入專案資料夾後，依序輸入以下指令：

```bash
# 1. 建立 Python 虛擬環境
python -m venv venv

# 2. 啟動虛擬環境
# Windows (CMD) 執行：
venv\Scripts\activate
# macOS / Linux 執行：
source venv/bin/activate

# 3. 安裝所需套件（成功啟動虛擬環境後，指令列最前面會出現 (venv) 字樣）
pip install flask pillow werkzeug yt-dlp
```
*(建議定期執行 `pip install -U yt-dlp` 以保持 YouTube 下載功能正常)*

### 4. 確認資料夾結構
確保靜態檔案與網頁模板放置於 Flask 預設路徑下：
```text
/
├── app.py
├── templates/
│   └── index.html
├── static/
│   └── app.js
├── temp/          # 執行時自動建立（存放暫存影片與工作區）
└── output/        # 執行時自動建立（存放匯出的 .zip 貼圖包）
```

---

## 🚀 啟動與使用教學

### 1. 啟動伺服器
1. 按照上面步驟打開 **CMD（或 Terminal）** 並用 `cd` 進入專案資料夾（如果已經開住並見到 `(venv)` 可以直接跳到第 3 步）。
2. 啟動虛擬環境：
   - **Windows (CMD)**：`venv\Scripts\activate`
   - **macOS / Linux**：`source venv/bin/activate`
3. 輸入以下指令啟動本地伺服器：
   ```bash
   python app.py
   ```
4. 當畫面出現以下訊息，代表伺服器已成功啟動：
   ```text
   ==================================================
   WhatsApp Sound Sticker Tool
   Open -> [http://127.0.0.1:5000](http://127.0.0.1:5000)
   ==================================================
   ```
5. 打開瀏覽器（Chrome / Edge / Safari），在網址列輸入 **`http://127.0.0.1:5000`** 並前往。

> ⚠️ **注意事項**：使用期間請**唔好關閉**呢個黑色 CMD / Terminal 視窗；用完之後如果想停止伺服器，喺視窗內按 `Ctrl + C` 即可關閉。

### 2. 載入影片或舊貼圖包
在頁面頂部工具列選擇其中一種方式開始：
- **YouTube 影片**：貼上 YouTube 連結後按 **「載入」**（系統會自動下載並轉為高關鍵影格率 MP4 以便流暢拉動時間軸）。
- **本地影片**：按 **「上傳本地片」** 選擇電腦內嘅影片檔（檔案上限 500MB）。
- **接續編輯舊 Pack**：按 **「匯入舊 Pack (.zip)」**，可將之前匯出嘅 `.zip` 貼圖包重新載入清單，調整順序或加入新片段。

### 3. 調整裁切範圍與剪輯片段
1. **調整 1:1 畫面**：在播放器畫面上拖動紅色框移動位置，或拖動四個角落調整裁切大小。
2. **設定時間區間**：
   - 播放或拖動時間軸，按 **「用而家時間 → start」** 及 **「用而家時間 → end」**，或直接手動輸入時間（格式如 `0:03.5`）。
   - 每段長度須介乎 **0.5 秒至 10 秒** 之間。
3. **聲畫微調（選填）**：如發現聲音與畫面有偏差，可調整 **「聲畫微調(s)」**（負數代表聲音提前，正數代表聲音延遲，修改後會自動試播；亦可隨時按 **「預覽目前片段」** 檢查效果）。
4. **加入清單**：確認無誤後按 **「加入呢段」**，右側清單會顯示已加入嘅貼圖，可使用 `↑`、`↓` 排序或按 `🔊` 單獨試播。

### 4. 匯出貼圖包並匯入手機 WhatsApp
1. 在頂部填寫 **「貼圖包名稱」** 及 **「作者」**，並確保右側清單有 **3 至 30 張** 片段。
2. 按下右側底部嘅 **「匯出 zip」**，系統完成轉檔後會自動下載 `.zip` 檔案（同時保存於 `output/` 資料夾）。
3. 將 `.zip` 傳送至手機，並透過支援匯入自訂貼圖包嘅第三方 App 匯入至 WhatsApp：
   - **iOS**：[Sticker Maker Studio (App Store)](https://apps.apple.com/us/app/sticker-maker-studio/id1443326857)
   - **Android**：[Sticker maker for WhatsApp (Google Play)](https://play.google.com/store/apps/details?id=com.marsvard.stickermakerforwhatsapp)

### 5. 清理空間
- **清除所有 Temp**：刪除 `temp/` 內所有下載及上傳嘅暫存影片與編輯工作區（會重設目前未匯出嘅畫面進度）。
- **清除所有 Output (.zip)**：刪除 `output/` 內所有已匯出嘅 `.zip` 成品檔案。

<img width="1600" height="759" alt="image" src="https://github.com/user-attachments/assets/abdae132-3d73-4f7f-a50a-5758a7901430" />
