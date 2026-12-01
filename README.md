# Xe Tăng Hỗn Chiến — bản tự chạy trên web riêng

Gói này gồm:

- `server.js` — máy chủ Node.js (không cần cài thư viện). Nó vừa phát trang game, vừa chuyển dữ liệu online giữa các máy qua WebSocket ở đường dẫn `/ws`.
- `public/index.html` — game xe tăng.
- `public/room.js` — lớp nối game với máy chủ.
- `package.json`, `render.yaml` — cấu hình để đăng lên Render.

Yêu cầu: Node.js 18 trở lên.

## 1. Chạy thử trên máy nhà (5 phút)

```bash
node server.js
```

Mở `http://localhost:3000` trên máy tính.

Muốn điện thoại cùng mạng Wi-Fi vào chơi: xem IP máy tính (Windows: `ipconfig`, tìm IPv4, ví dụ `192.168.1.10`), rồi trên điện thoại mở `http://192.168.1.10:3000`. Nếu không vào được, cho phép Node.js qua Windows Firewall.

## 2. Đăng lên mạng bằng Render (khuyên dùng — miễn phí, 1 địa chỉ cho tất cả)

1. Tạo repo GitHub, đẩy toàn bộ thư mục này lên (giữ nguyên cấu trúc `server.js`, `public/`…).
2. Vào https://render.com → đăng nhập bằng GitHub → **New +** → **Web Service** → chọn repo vừa tạo.
3. Điền:
   - Runtime: **Node**
   - Build Command: để trống (hoặc `npm install`)
   - Start Command: `node server.js`
   - Instance Type: **Free**
4. Bấm **Create Web Service**, đợi 1–2 phút. Render cho bạn địa chỉ dạng `https://ten-cua-ban.onrender.com`.
5. Gửi địa chỉ đó cho bạn bè → mở trên điện thoại → một người **Tạo phòng mới**, gửi mã 4 ký tự, mọi người nhập mã vào.

Hoặc dùng file `render.yaml` có sẵn: trên Render chọn **New + → Blueprint** và trỏ tới repo.

Lưu ý gói Free của Render: không ai vào trong khoảng 15 phút thì máy chủ "ngủ"; lần mở đầu tiên sau đó mất khoảng 30–60 giây để thức dậy. Đợi một chút là chơi bình thường.

## 3. Muốn dùng Netlify cho phần trang

Netlify chỉ chứa trang tĩnh, không chạy được máy chủ WebSocket lâu dài, nên vẫn cần máy chủ ở Render (bước 2).

1. Làm bước 2 để có máy chủ, ví dụ `https://ten-cua-ban.onrender.com`.
2. Mở `public/room.js`, sửa dòng:
   ```js
   window.ROOM_SERVER = window.ROOM_SERVER || '';
   ```
   thành:
   ```js
   window.ROOM_SERVER = window.ROOM_SERVER || 'wss://ten-cua-ban.onrender.com/ws';
   ```
3. Vào https://app.netlify.com → **Add new site → Deploy manually** → kéo thả thư mục `public/` vào. Netlify cho địa chỉ dạng `https://ten-game.netlify.app`.

## Sửa game

Toàn bộ game nằm trong `public/index.html`. Sửa xong thì đẩy lên GitHub, Render (hoặc Netlify nếu nối với GitHub) sẽ tự đăng lại.

## Kiểm tra máy chủ

`https://ten-cua-ban.onrender.com/health` trả về `ok` là máy chủ đang chạy.
