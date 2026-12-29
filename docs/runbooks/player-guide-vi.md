# Hướng dẫn người chơi FreeWorld (Tiếng Việt)

Bản ứng viên `0.2.0-proposed` — **chưa được phát hành công khai**. Chơi đơn (solo)
hoạt động không cần máy chủ; chơi chung dùng giao thức Open, không có máy chủ trung tâm,
không phải blockchain và không có bảo đảm hoàn tất giao dịch.

## 1. Bắt đầu chơi đơn

- Mở tệp `artifacts/web/FreeWorld.html` trong trình duyệt máy tính để bàn gần đây (WebGL 2, WebAssembly,
  Web Crypto có Ed25519). Nếu trình duyệt hạn chế `file://`, chạy `npm start` và mở
  `http://127.0.0.1:8080/`.
- Chọn **Continue solo** để vào thế giới riêng. Chơi đơn không cần node Freenet.
- Điều khiển: WASD/Shift/Space để đi/chạy/nhảy; phím 1–8 mở Pack/Craft/Build/Village/
  Market/Map/Worlds/Journal; E để tương tác; Esc đóng bảng; `?` mở hướng dẫn.
- Chọn cây/đá rồi nhấn E để thu thập; mở Craft để tạo vật phẩm; chọn ô đất và Build để
  dựng nhà; dùng Map để xem nhà, người chơi và đánh dấu.
- Muốn thử bản đồ mẫu: chọn **Try Reed Landing** trong màn hình bắt đầu/Worlds. Đây là
  hồ sơ tạm tách biệt, không tự nhập vào thế giới đang chơi.

## 2. Lưu và khôi phục an toàn

- **Pack → Save or restore traveler** tạo tệp `.traveler` mã hóa bằng mật khẩu (tối thiểu
  12 ký tự). Hãy dùng mật khẩu dài, duy nhất và giữ cả tệp lẫn mật khẩu; không ai có thể
  khôi phục nếu mất mật khẩu.
- **Worlds → Export map** tạo tệp lịch sử thế giới (công khai tên người chơi, ghi chú,
  giao dịch, nhà, ID người chơi). Tệp không chứa khóa riêng hay vị trí trực tiếp.
- Khôi phục traveler theo quy trình xác nhận: xem ID cũ/mới và giao dịch đang chờ, xác
  nhận rồi mới đổi danh tính. Sai mật khẩu/tệp hỏng sẽ không làm mất danh tính hiện tại.
- Nhập bản đồ có xem trước và xác nhận; nhập bản đồ không tự đổi traveler và ngược lại.
- Game không dùng IndexedDB: dữ liệu bền nằm trong contract Freenet; ở chế độ local/solo chỉ giữ trong bộ nhớ trang, hãy xuất traveler
  và bản đồ ngay vì dữ liệu có thể mất khi tải lại trang.

## 3. Chơi chung (Open)

- Open không có máy chủ trung tâm, không có trọng tài hay dịch vụ vận hành. Người chơi
  đồng bộ hành động đã ký qua hợp đồng Freenet; kết quả có thể tạm thời và thay đổi nếu
  một nhánh lịch sử đến muộn.
- Stewarded **chưa khả dụng** trong bản này; không bật ngầm. Không gọi Open là đồng thuận
  mạng.
- Mọi hành động đã ký (tên, ghi chú, giao dịch, nhà, vị trí gần đây) có thể bị người
  khác đọc và lưu giữ; không đăng thông tin cá nhân/nhạy cảm. Không có bảo đảm xóa hoặc
  thu hồi dữ liệu đã lan truyền; ẩn/kiểm duyệt chỉ là hiển thị, không xóa lịch sử.
- Không dùng vật phẩm trong game làm tài sản có giá trị thật, cá cược hay tiền ảo.
- Không tin trang lạ yêu cầu mật khẩu traveler/khóa riêng. Chỉ mở traveler trong bản
  client bạn tin cậy.

## 4. Giới hạn đã biết

- Bản này là ứng viên thử nghiệm: các mô-đun luật Rust v2 chưa được biên dịch trong môi
  trường đóng gói; một số bảng kinh tế/tiến trình/mùa chỉ ở mức xem trước.
- Lịch sử Open tăng mãi, không nén/xóa; nhóm nhỏ nên dùng atlas riêng, sao lưu bản đồ
  và thử khôi phục. Hiệu năng trình duyệt/điện thoại thật, mạng diện rộng và kiểm toán
  bảo mật độc lập chưa được kiểm chứng.
- Không có dịch vụ hỗ trợ trực tuyến tự động; xem `docs/runbooks/consent-and-support.md`.

## 5. Hỗ trợ và sự đồng ý

- Dữ liệu công khai trong lịch sử đã ký là không thể xóa khỏi bản sao của người khác.
  Tùy chọn cá nhân (ẩn/chặn, báo cáo cục bộ) được lưu trên thiết bị và không tự gửi đi.
- Báo cáo sự cố: lưu bản xuất bản đồ/traveler (không gửi kèm mật khẩu/khóa), mô tả thời
  điểm và hành vi; gửi cho người vận hành theo kênh được công bố trong đợt thử nghiệm.
- Bằng chứng, giới hạn và quyết định phát hành: `verification/reports/release/DECISION.md`,
  `verification/reports/release/RELEASE-NOTES.md`, `verification/evidence/P16/`.
