# Mini School

Web app trắc nghiệm giải trí về meme/lore Mini School. Nội dung câu hỏi được đọc trực tiếp từ `../cau-hoi-meme-truong-con-tu-nhom.json`; SQLite được tạo tự động trong thư mục dự án.

## Chạy ứng dụng

Cần Node.js 24 trở lên (dùng module `node:sqlite` có sẵn, không cần cài package):

```powershell
cd minischool
node server.js
```

Mở [http://localhost:3000](http://localhost:3000). Đổi cổng bằng biến môi trường `PORT`, ví dụ `$env:PORT=3100; node server.js`.

## Luật chơi

- Contest mở từ 00:00 thứ Bảy đến trước 00:00 thứ Hai theo giờ Việt Nam; thời gian được tính ở backend.
- Mỗi tuần có bộ 20 câu được xáo trộn xác định từ ISO week, nên mọi người nhận cùng một bộ câu.
- Mỗi mã người chơi trên thiết bị có tối đa 3 lượt/tuần; mỗi câu contest có 20 giây. Điểm câu đúng gồm 100 điểm cộng tối đa 40 điểm tốc độ.
- Bảng tuần ghi nhận điểm cao nhất của mỗi biệt danh/mã người chơi. Lịch sử các tuần trước vẫn xem được.
- Luyện tập lọc theo chủ đề/độ khó, chọn 10/20/30 câu; đáp án và giải thích hiện sau mỗi câu. Điểm luyện tập không tham gia bảng đấu.
- Biệt danh và mã người chơi được giữ ở localStorage trên trình duyệt; thành tích lưu trong `minischool.sqlite`.

## Lưu ý dữ liệu

Nội dung dùng cho giải trí. Các mục meme chế được gắn nhãn “Meme chế hư cấu, giải trí”. Không đưa dữ liệu nhạy cảm vào biệt danh.