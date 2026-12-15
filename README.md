# WA-Sound-Sticker-Tool
Make Sound Sticker for WhatsApp directly from YouTube / Videos from Local.

WhatsApp 有聲 Sticker 製作工具 (WA Sound Sticker Tool)

一個本機執行的網頁工具，可以貼上 YouTube 連結下載影片、透過時間軸截取片段、鎖定 1:1 正方形裁切，並自動壓縮為符合 WhatsApp 規格的動態貼圖（.webp）與語音（.opus），最後打包成 .zip 匯出。同時支援重新匯入先前匯出的 .zip 貼圖包進行排序調整、刪除或加入新片段。

系統需求

執行本工具前，請確保電腦已安裝以下環境與套件：

Python 3.9 或以上版本

FFmpeg（包含 ffmpeg 與 ffprobe）：必須加入系統環境變數（PATH），供影片轉碼、裁切及 WebP / Opus 壓縮使用。

Node.js：供 yt-dlp 解析部分 YouTube 影片驗證使用。

安裝系統依賴參考

macOS (Homebrew)：

brew install python ffmpeg node


Ubuntu / Debian：

sudo apt update && sudo apt install -y python3 python3-venv python3-pip ffmpeg nodejs


Windows (Winget)：

winget install Python.Python.3.11 Gyan.FFmpeg OpenJS.NodeJS.LTS


安裝步驟

進入專案資料夾：

cd wa_sticker_tool


建立並啟動 Python 虛擬環境（建議）：

macOS / Linux：

python3 -m venv venv
source venv/bin/activate


Windows (PowerShell)：

python -m venv venv
.\venv\Scripts\Activate.ps1


安裝 Python 必要套件：

pip install flask yt-dlp Pillow


啟動方式

執行啟動腳本或直接執行 app.py：

macOS / Linux：

chmod +x run.sh
./run.sh


或直接執行：

python3 app.py


Windows：

python app.py


開啟瀏覽器並前往：

http://127.0.0.1:5000


使用教學

1. 製作全新貼圖包

在右上角填寫貼圖包名稱與發佈者。

貼上 YouTube 連結並按「載入」，等待影片下載完成。

拖動畫面上的 1:1 正方形裁切框（拖曳框內可移動位置，拉動右下角可調整大小）。

透過時間軸或「用而家時間 → start / end」設定片段起訖時間（每段最長 10 秒），按「加入呢段」。

重複加入至少 3 個片段（最多 30 個），可使用右側清單的 ↑ / ↓ 調整順序。

按「匯出 zip」下載成品。

2. 重新匯入舊貼圖包進行調整

按右上角「匯入舊 Pack (.zip)」，選擇先前由本工具匯出的 .zip 檔案。

右側清單會載入原有貼圖，可按 🔊 試聽聲音、調整前後順序或刪除不需要的貼圖。

如需追加新貼圖，可繼續貼上新 YouTube 連結並加入新片段，完成後再按「匯出 zip」重新打包。

匯出 ZIP 結構與規格

匯出的 .zip 檔案包含以下內容，並已自動套用 WhatsApp 規格限制：

01.webp, 02.webp, ...：512×512 px 動態 WebP，自動調整幀率與畫質確保單檔 ≤ 500 KB。

01.opus, 02.opus, ...：48kHz 單聲道 Opus 音訊檔（與對應編號貼圖配對）。

tray.png：96×96 px 貼圖包圖示，檔案大小 ≤ 50 KB。

title.txt：貼圖包名稱。

author.txt：發佈者名稱。
