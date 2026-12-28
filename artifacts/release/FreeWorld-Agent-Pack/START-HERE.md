# FreeWorld • Bộ đặc tả triển khai và prompt giao việc

**Bản giao việc 1.0 · 27/12/2026 · Mã gốc FreeWorld 0.1.0 · Đích đề xuất 0.2.0**

Mục tiêu đầu tiên là một nhóm 8 người trên 3 node có thể xây làng, giao dịch, mất kết nối rồi quay lại mà không vô tình nhân đôi vật phẩm hoặc làm mất bản lưu. Đây là mục tiêu nghiệm thu do người soạn đề xuất. Chưa có kết quả đo ở quy mô này.

## Bắt đầu trong 5 phút

1. Giải nén gói. Thư mục `FreeWorld/` chứa nguyên mã nguồn alpha đã đối chiếu với bản gốc. `prompts/` chứa 17 prompt độc lập bằng tiếng Anh để giao cho coding agent. Không dán toàn bộ tài liệu này cho mọi agent.
2. Giao **P00** cho agent điều phối. Nếu chỉ dùng một agent, yêu cầu nó đọc từng prompt theo thứ tự phụ thuộc, triển khai và kiểm thử từng phần rồi mới chuyển bước. Prompt P00 có thể chạy ngay.
3. Giao **P01** để chốt đường cơ sở và **P02** để chốt định dạng dữ liệu sau khi P01 có bộ mẫu. Đừng cho nhiều agent tự sửa cùng một hàm trong `rules/game.rs`.
4. Dùng bản thử nghiệm **Open** làm mặc định. Chỉ mở nhánh **Stewarded** nếu chủ atlas muốn giao quyền sắp thứ tự hành động cho một bên vận hành. P05 được phép làm mô hình thử nghiệm cục bộ, không có quyền tự bật dịch vụ cho người chơi.
5. Giao **P16** quyết định phát hành dựa trên bằng chứng. Trạng thái ban đầu là **NO-GO cho mạng công khai**. Chưa có ủy quyền đưa game, bản đồ hoặc dữ liệu người thật lên mạng.

### Prompt khởi động dành cho người điều phối

```text
You are the implementation lead for FreeWorld. Work in the supplied FreeWorld/ source tree. Read prompts/P00.md first, inspect ROADMAP.json and the evidence directory, and execute P00. Preserve the shipped v1 saves and offline client. Produce the integration branch, baseline and dependency ledger, then execute the eligible work packages in waves. Use separate workers only when the owner and your environment permit them. Read the actual prompt for each task. Keep Open as the default. No live publication, internet load generation or use of real identities. Report evidence, limitations and a GO / NO-GO decision for each release tier. Never claim a pass from a plan.
```

### Quyết định quan trọng nhất

| Hạng mục | Open, mặc định | Stewarded, tùy chọn riêng |
|---|---|---|
| Ai quyết định kết quả | Cùng một luật Rust và thứ tự phát lại xác định | Một dịch vụ do cộng đồng chọn xếp thứ tự và ký quyết định cho atlas đó |
| Khi bị chia mạng | Có thể tiếp tục chơi. Kết quả có thể đổi khi nối lại | Được dự đoán cục bộ. Giao dịch chờ xác nhận nếu không gặp được bên vận hành |
| Di chuyển | Kiểm tra đường đi và chi phí theo lượt | Có thêm hạn mức theo nhịp do dịch vụ cấp |
| Chống nhiều tài khoản | Không bảo đảm mỗi người một khóa | Có thể áp hạn mức theo suất tham gia. Một suất chưa chứng minh danh tính thật |
| Dọn lịch sử | Chỉ dọn bộ nhớ đệm hoặc tạo atlas kế nhiệm có sự đồng ý rõ ràng | Có thể giữ ảnh chụp trạng thái có chữ ký và phần lịch sử mới theo chính sách đã công bố |
| Độ chắc chắn giao dịch | Kết quả tạm thời | Xác nhận có điều kiện tin cậy bên vận hành. Không có đồng thuận toàn mạng |

**Không trộn hai nền kinh tế.** Một khóa có thể nhận diện cùng người chơi nhưng không được mang của cải từ atlas tùy chỉnh có sản lượng cao sang atlas hạn chế. Trong từng atlas, vật phẩm đi qua cổng chỉ theo chính sách của nhóm realm. Giá trị mặc định của alpha được giữ khi mở bản lưu cũ.

## Căn cứ kỹ thuật

Đã so sánh từng tệp với ZIP gốc, đọc mã đồng bộ, xử lý hành động, giao diện WASM và client. Đã chạy lại 11 test Node/WASM và 58 trường hợp kiểm tra merge trên một node Freenet local. Hai thuộc tính delta chuyên biệt chưa có mẫu trong lần chạy fdev. Lần chuẩn bị này không chạy lại Rust native, trình duyệt, mạng Internet hay đo GPU. Không xem kết quả cũ là kết quả cho bản nâng cấp.

| Vị trí trong mã gốc | Điều quan sát được | Việc giao |
|---|---|---|
| `rules/lib.rs`, `Log::view` | Duyệt theo lớp từ root, sắp xếp ID trong mỗi lớp. Lệnh đến trễ có thể thay đổi kết quả đã hiển thị | P02, P03 |
| `rules/browser.rs`, `dispatch` | Sao chép log, dựng lại view và trả toàn bộ sự kiện khi merge, kể cả vị trí | P03, P04 |
| `rules/contract.rs`, `summarize_state` | Mỗi gói thêm 16 byte vào summary. 100.000 gói tương ứng 1.600.000 byte cho riêng summary | P03 |
| `src/store.js`, `commit` | Quyết định lưu dựa vào tip, độ dài lịch sử và rejected. Gói đang đợi cha có thể không làm đổi ba giá trị này | P04 |
| `src/store.js`, `reconcile` | Đọc lại toàn bộ trạng thái mỗi 16 giây, gửi lại theo nhóm 40 gói | P04, P14 |
| `src/main.js`, `src/scene.js` | Khoảng cách 2,22 ô, tốc độ và hồi nhà do client xử lý. `Here` không xác nhận quyền hành động | P06 |
| `rules/game.rs` | Túi đồ chung đi qua realm sản lượng 1–4. Luật thành viên cho phép tự gia nhập. Tưới cây được tính theo thao tác | P07, P08 |
| `scripts/host-map.mjs` | Có thể hợp lịch sử cũ trong backup vào file mới. Phải xử lý biên phiên bản trước khi có pruning | P09 |
| `src/scene.js`, `set` | So sánh JSON của địa hình thay đổi rồi tạo lại nhóm cây và công trình | P12 |

### Phép đo ưu tiên công việc

Đo sơ bộ trong Node 24 trên Linux x64, một tiến trình, khóa thử nghiệm, chuỗi lệnh đổi tên tuyến tính. Mỗi mức có 5 lần reset và 11 lần thêm một gói vị trí sau khởi động. Đã tính chi phí đưa JSON vào và ra khỏi WASM, không tính tạo chữ ký, vẽ hình hoặc mạng.

| Số lệnh | Byte JSON của mảng gói | Reset trung vị | Thêm 1 Here trung vị |
|---:|---:|---:|---:|
| 10 | 3.103 | 2,95 ms | 0,50 ms |
| 100 | 31.363 | 24,79 ms | 1,14 ms |
| 500 | 157.363 | 114,88 ms | 4,32 ms |
| 1.000 | 314.863 | 230,35 ms | 6,85 ms |
| 2.000 | 630.863 | 456,59 ms | 15,16 ms |

Ở 60 FPS, một khung hình chỉ có khoảng 16,67 ms. Đây là dấu hiệu cần đo trên trình duyệt và tách presence khỏi đường xử lý kinh tế. Số đo này không dự đoán FPS thực tế. Chạy lại từ thư mục FreeWorld bằng `node ../tools/baseline.mjs`. Xem số liệu gốc trong `evidence/sample.json`.

## Thứ tự thực hiện

Bảng phân công bên dưới được tạo từ cùng dữ liệu phụ thuộc với ROADMAP.json. Cột phụ thuộc chỉ ra phần phải tích hợp trước khi nghiệm thu. Có thể viết fixture và mock trong khi chờ. Dấu * đánh dấu nhánh Stewarded tùy chọn.

| ID | Phần việc | Phụ thuộc trực tiếp | Ca nghiệm thu chính |
|---|---|---|---|
| P00 | Điều phối, đóng băng bản gốc | Start here | FW-001 |
| P01 | Đo hiệu năng, tạo bộ mẫu | P00 | FW-002, FW-003 |
| P02 | Định dạng v2, luật phát lại chuẩn | P01 | FW-004, FW-005, FW-006, FW-007 |
| P03 | Tối ưu phát lại, summary và delta | P02 | FW-008, FW-009, FW-010 |
| P04 | Đồng bộ client, vị trí, phục hồi kết nối | P03 | FW-011, FW-012, FW-013, FW-014 |
| P05* | Nhánh có bên vận hành, tùy chọn | P03 | FW-015, FW-016, FW-017 |
| P06 | Di chuyển, va chạm, giới hạn hành động | P02 (+ P05 in Stewarded) | FW-018, FW-019, FW-020, FW-021 |
| P07 | Danh tính, kiểm duyệt, quyền thành viên | P02 (+ P05 in Stewarded) | FW-022, FW-023, FW-024 |
| P08 | Bảo toàn tài sản, farming, chợ liên realm | P06, P07 (+ P05 in Stewarded) | FW-025, FW-026, FW-027 |
| P09 | Checkpoint, lưu trữ, chuyển bản | P03, P08 (+ P05 in Stewarded) | FW-028, FW-029, FW-030, FW-031 |
| P10 | NPC, đối kháng PvE theo lượt | P08 | FW-032, FW-033 |
| P11 | Tiến trình, mùa, công trình cộng đồng | P10 | FW-034, FW-035, FW-036 |
| P12 | Hiệu năng GPU, mobile, trợ năng | P01 | FW-037, FW-038, FW-039 |
| P13 | Tích hợp trải nghiệm và bản lưu | P04, P09, P11, P12 (+ P05 in Stewarded) | FW-040, FW-041 |
| P14 | Đa node, chia cắt mạng, tải và chi phí | P13 (+ P05 in Stewarded) | FW-042, FW-043, FW-044, FW-045 |
| P15 | Rà soát an toàn và dữ liệu độc lập | P13 (+ P05 in Stewarded) | FW-046, FW-047, FW-048 |
| P16 | Đóng gói, vận hành, cổng phát hành | P14, P15 (+ P05 in Stewarded) | FW-049, FW-050, FW-051, FW-052 |

Các ca trong bảng là tiêu chí giao việc mới. **Chưa có ca nào được đánh dấu đạt cho v2.** Mỗi prompt kèm thuật toán, phạm vi chỉnh sửa và ví dụ kiểm chứng riêng.

## Bàn giao cho từng agent

- Trong ZIP, mỗi tệp `prompts/Pxx.md` đã chứa phần luật chung và phần việc cụ thể. Gửi tệp đó cùng mã nguồn, các báo cáo tiền nhiệm và `acceptance.csv`. Agent điều phối còn cần `ROADMAP.json`. Khi chỉ dùng tài liệu tổng hợp, sao chép phần **Shared implementation contract** và mục Pxx cần giao.
- Dùng `reports/Pxx.json` và `reports/Pxx.md` để ghi kết quả. Giữ bằng chứng theo mã ca kiểm thử. Không ghép kết quả đo của hai bản build hay hai chế độ chơi.
- Chạy lại P09 sau khi có nội dung P10–P11. Lịch sử thưởng, trạng thái nhiệm vụ và lượt chiến đấu có thể bị mất nếu schema snapshot chưa chứa dữ liệu mới.
- Với mỗi bản ứng viên, sao chép `results-template.csv` thành `results-open.csv` hoặc `results-stewarded.csv`. Điền `profile`, mã SHA-256 của manifest bản build vào `build`, trạng thái, kết quả quan sát, người duyệt, đường dẫn bằng chứng tương đối và SHA-256 của tệp bằng chứng. Giữ thư mục bằng chứng bên dưới thư mục chứa CSV. Nếu bằng chứng lớn, dẫn tới một manifest đã kiểm tra chứa hash từng tệp.

```bash
# Chạy từ thư mục chứa prompts/ và tools/
cp results-template.csv results-open.csv
# Sau khi chạy test và điền kết quả, dùng digest thực tế của manifest bản build
BUILD=$(sha256sum FreeWorld/release-manifest.json | cut -d' ' -f1)
python3 tools/gate.py --profile open --tier pilot --build "$BUILD" --results results-open.csv
```

`release-manifest.json` là tệp P00/P16 phải tạo trong quá trình triển khai. Bản alpha gốc chưa có tệp này. Công cụ chỉ kiểm tra tính đầy đủ của bản ghi và đối chiếu hash. Nó không chạy game, không đánh giá nội dung bằng chứng và không tự cấp phép phát hành. Khi chưa điền kết quả, trả về NO-GO là đúng thiết kế.

### Cổng quyết định

| Cấp | Bằng chứng bắt buộc, cộng dồn từ cấp trước |
|---|---|
| local | Build sạch, phục hồi, luật, bản lưu, solo, web container và gameplay |
| pilot | 3 peer thật, 8 người giả lập, kiểm thử chia mạng, máy desktop mục tiêu, rà soát nội bộ, diễn tập quay lui |
| canary | Thử WAN riêng được cho phép, giới hạn tài nguyên đã chứng minh, có quyết định và phạm vi thử công khai cụ thể |
| broad | Kết quả canary thực tế, kiểm định bảo mật độc lập, thiết bị di động thật và phê duyệt triển khai rộng |

Nếu chỉ phát hành desktop, chủ sản phẩm có thể phê duyệt một bộ tiêu chí riêng và bỏ tuyên bố hỗ trợ mobile. Không tự chuyển ca chưa chạy thành PASS. Đề xuất MVP ngoài mạng công khai là **Open với nhóm nhỏ trên lab riêng**. Chỉ xem xét mở rộng sau khi đạt mục tiêu cơ bản và hiểu rõ giới hạn phục hồi.

### Tài liệu chuẩn

- [Freenet Developer Guide](https://freenet.org/build/)
- [Tutorial về contract và web container](https://freenet.org/build/manual/tutorial/)
- [TypeScript SDK](https://freenet.org/build/manual/typescript-sdk/)

Các ngưỡng hiệu năng, luật XP, mô hình phân quyền, giao thức v2 và nhánh có người vận hành là đề xuất thiết kế của bộ prompt. Chúng chưa phải tính năng đã triển khai hoặc cam kết từ Freenet.
