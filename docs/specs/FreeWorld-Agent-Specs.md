# FreeWorld • Bộ đặc tả triển khai và prompt giao việc

**Bản giao việc 1.0 · 27/12/2026 · Mã gốc FreeWorld 0.1.0 · Đích đề xuất 0.2.0**

Mục tiêu đầu tiên là một nhóm 8 người trên 3 node có thể xây làng, giao dịch, mất kết nối rồi quay lại mà không vô tình nhân đôi vật phẩm hoặc làm mất bản lưu. Đây là mục tiêu nghiệm thu do người soạn đề xuất. Chưa có kết quả đo ở quy mô này.

## Bắt đầu trong 5 phút

1. Giải nén gói. Thư mục `FreeWorld/` chứa nguyên mã nguồn alpha đã đối chiếu với bản gốc. `prompts/` chứa 17 prompt độc lập bằng tiếng Anh để giao cho coding agent. Không dán toàn bộ tài liệu này cho mọi agent.
2. Giao **P00** cho agent điều phối. Nếu chỉ dùng một agent, yêu cầu nó đọc từng prompt theo thứ tự phụ thuộc, triển khai và kiểm thử từng phần rồi mới chuyển bước. Prompt P00 có thể chạy ngay.
3. Giao **P01** để chốt đường cơ sở và **P02** để chốt định dạng dữ liệu sau khi P01 có bộ mẫu. Đừng cho nhiều agent tự sửa cùng một hàm trong `contracts/legacy-world/src/game.rs`.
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
| `contracts/legacy-world/src/lib.rs`, `Log::view` | Duyệt theo lớp từ root, sắp xếp ID trong mỗi lớp. Lệnh đến trễ có thể thay đổi kết quả đã hiển thị | P02, P03 |
| `contracts/legacy-world/src/browser.rs`, `dispatch` | Sao chép log, dựng lại view và trả toàn bộ sự kiện khi merge, kể cả vị trí | P03, P04 |
| `contracts/legacy-world/src/contract.rs`, `summarize_state` | Mỗi gói thêm 16 byte vào summary. 100.000 gói tương ứng 1.600.000 byte cho riêng summary | P03 |
| `packages/world-client/src/store.js`, `commit` | Quyết định lưu dựa vào tip, độ dài lịch sử và rejected. Gói đang đợi cha có thể không làm đổi ba giá trị này | P04 |
| `packages/world-client/src/store.js`, `reconcile` | Đọc lại toàn bộ trạng thái mỗi 16 giây, gửi lại theo nhóm 40 gói | P04, P14 |
| `apps/web/src/main.js`, `packages/renderer-three/src/scene.js` | Khoảng cách 2,22 ô, tốc độ và hồi nhà do client xử lý. `Here` không xác nhận quyền hành động | P06 |
| `contracts/legacy-world/src/game.rs` | Túi đồ chung đi qua realm sản lượng 1–4. Luật thành viên cho phép tự gia nhập. Tưới cây được tính theo thao tác | P07, P08 |
| `scripts/freenet/host-map.mjs` | Có thể hợp lịch sử cũ trong backup vào file mới. Phải xử lý biên phiên bản trước khi có pruning | P09 |
| `packages/renderer-three/src/scene.js`, `set` | So sánh JSON của địa hình thay đổi rồi tạo lại nhóm cây và công trình | P12 |

### Phép đo ưu tiên công việc

Đo sơ bộ trong Node 24 trên Linux x64, một tiến trình, khóa thử nghiệm, chuỗi lệnh đổi tên tuyến tính. Mỗi mức có 5 lần reset và 11 lần thêm một gói vị trí sau khởi động. Đã tính chi phí đưa JSON vào và ra khỏi WASM, không tính tạo chữ ký, vẽ hình hoặc mạng.

| Số lệnh | Byte JSON của mảng gói | Reset trung vị | Thêm 1 Here trung vị |
|---:|---:|---:|---:|
| 10 | 3.103 | 2,95 ms | 0,50 ms |
| 100 | 31.363 | 24,79 ms | 1,14 ms |
| 500 | 157.363 | 114,88 ms | 4,32 ms |
| 1.000 | 314.863 | 230,35 ms | 6,85 ms |
| 2.000 | 630.863 | 456,59 ms | 15,16 ms |

Ở 60 FPS, một khung hình chỉ có khoảng 16,67 ms. Đây là dấu hiệu cần đo trên trình duyệt và tách presence khỏi đường xử lý kinh tế. Số đo này không dự đoán FPS thực tế. Chạy lại từ thư mục FreeWorld bằng `node ../tools/baseline.mjs`. Xem số liệu gốc trong `verification/evidence/sample.json`.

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

- Trong ZIP, mỗi tệp `prompts/Pxx.md` đã chứa phần luật chung và phần việc cụ thể. Gửi tệp đó cùng mã nguồn, các báo cáo tiền nhiệm và `verification/acceptance/acceptance.csv`. Agent điều phối còn cần `ROADMAP.json`. Khi chỉ dùng tài liệu tổng hợp, sao chép phần **Shared implementation contract** và mục Pxx cần giao.
- Dùng `verification/reports/Pxx.json` và `verification/reports/Pxx.md` để ghi kết quả. Giữ bằng chứng theo mã ca kiểm thử. Không ghép kết quả đo của hai bản build hay hai chế độ chơi.
- Chạy lại P09 sau khi có nội dung P10–P11. Lịch sử thưởng, trạng thái nhiệm vụ và lượt chiến đấu có thể bị mất nếu schema snapshot chưa chứa dữ liệu mới.
- Với mỗi bản ứng viên, sao chép `results-template.csv` thành `verification/results/open.csv` hoặc `verification/results/stewarded.csv`. Điền `profile`, mã SHA-256 của manifest bản build vào `build`, trạng thái, kết quả quan sát, người duyệt, đường dẫn bằng chứng tương đối và SHA-256 của tệp bằng chứng. Giữ thư mục bằng chứng bên dưới thư mục chứa CSV. Nếu bằng chứng lớn, dẫn tới một manifest đã kiểm tra chứa hash từng tệp.

```bash
# Chạy từ thư mục chứa prompts/ và tools/
cp results-template.csv verification/results/open.csv
# Sau khi chạy test và điền kết quả, dùng digest thực tế của manifest bản build
BUILD=$(sha256sum FreeWorld/artifacts/manifests/release-manifest.json | cut -d' ' -f1)
python3 tools/verification/gate.py --profile open --tier pilot --build "$BUILD" --results verification/results/open.csv
```

`artifacts/manifests/release-manifest.json` là tệp P00/P16 phải tạo trong quá trình triển khai. Bản alpha gốc chưa có tệp này. Công cụ chỉ kiểm tra tính đầy đủ của bản ghi và đối chiếu hash. Nó không chạy game, không đánh giá nội dung bằng chứng và không tự cấp phép phát hành. Khi chưa điền kết quả, trả về NO-GO là đúng thiết kế.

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


---

## Shared implementation contract

You are implementing the assigned work package in FreeWorld. Inspect the existing source and prerequisite handoffs first. Produce working changes, tests and measurements in your assigned scope. A design-only reply is incomplete unless the assignment is explicitly a decision or review. Do not independently publish, contact people, start public load tests or overwrite player data. Use synthetic identities and disposable local nodes. Preserve existing user changes. Keep the project runnable between merges. Do not add a mandatory server to Open.

**Repository.** The project root contains Cargo.toml, package.json, contracts/legacy-world/src/, src/, scripts/, tests/, bin/ and artifacts/web/. Paths below are relative to that root. Read README.md, ARCHITECTURE.md and VERIFICATION.md. The supplied v1 archive has SHA-256 `991704a70f64606cdbbec47732e2f4c372ede3fcb35145a0d122b99228d4c52b`. Its Atlas ID is `4JHzcwwiyor9jbzuMTQeNyNFHmGzPcmJHNfZkZN2GEu3`. v1 uses literal domain `freeworld/v1/archipelago`, a JSON message signed with Ed25519, and a 16-byte ID rendered as 32 hex characters. Do not reinterpret old packets. Keep v1 read, export, solo and trusted restore working. Changes to action meaning require a new domain, release manifest and game contract ID. Never commit personal traveler files, signing keys, node data or real player traces.

**Authority.** Rust alone decides durable effects. Keep a deterministic reference replay and compare optimized results to it. The browser requests actions, renders and predicts. No client-provided balances, rewards, elapsed times, agent decisions or ambient randomness become facts. Store coordinates in integer hundredths of a tile, heights in eighths, and use checked arithmetic with explicitly bounded conversions. World tiles range from −72 through +72. Keep atomic item and escrow decisions inside one atlas. Keep literal machine codes separate from localized UI strings.

**Two release profiles.** Open is hostless and reversible under late merges. It enforces logical action costs, never promises real-time speed enforcement, finality, human uniqueness or bounded permanent history. Stewarded is a separately named opt-in experiment with an accountable ordering service, different contract parameters and separate economy. It can acknowledge decisions under a stated trust assumption. Never call it network consensus. Do not silently upgrade an Open save. If P05 is disabled, implement an explicit unsupported state for its controls and continue with Open.

**Merge rules.** For valid replica states, join must be associative, commutative and idempotent. Equal states yield a zero-byte delta. A locally invalid game action can be a valid signed intent. Preserve it for deterministic replay, give it no game effect and record the reason. Distinguish it from a malformed or unauthenticated packet, which never mutates state. No arrival-order eviction, blind prefix deletion, client-time expiration of durable effects, or eviction of tombstones that allows resurrection. A UI acknowledgement must distinguish local prediction, transport receipt, observed replicated inclusion, game acceptance and conditional settlement.

**Workflow.** Keep code in a dedicated branch or isolated copy. Own your listed modules. For shared seams return a small integration patch to P00. P00 controls central schemas, dispatch tables, dependency and lock files, release keys and generated outputs. Any worker can build temporary outputs inside its own copy. Record interface changes before dependents start. When an upstream interface is missing, finish local fixtures or tests with an explicitly named mock, report the dependency and do not call the integration passed.

**Verification.** On a clean copy use `sha256sum -c SHA256SUMS` before changing files. Use `npm ci`, `npm test`, `cargo test --locked --features contract`, `npm run compile`, `npm run test:node` and `python3 tests/browser.py` as applicable. Compile changed Rust before testing browser WASM. Verify both feature builds. Use an isolated local web URL for the hosted browser test. Node tests use a disposable port via FW_TEST_PORT. If working from the bundled tree, `node ../tools/baseline.mjs` measures the v1 release. Keep a separate v2 benchmark. Do not edit shipped artifacts to fake a pass.

**Handoff.** Return `verification/reports/Pxx.md` and a matching JSON record with task ID, branch or patch, prerequisite versions, changes, interface diff, commands, fixtures, test counts, measured values with units, environment, known failures, rollback and next owner. Mark each claim PASS, FAIL, BLOCKED, UNTESTED or N/A with evidence. Keep raw traces sanitized. All numbers in the assignment are proposed defaults or gates unless labeled measured. Complete the work and verify it before reporting success.

References for integration are [Freenet build](https://freenet.org/build/), [the tutorial](https://freenet.org/build/manual/tutorial/) and [the TypeScript SDK](https://freenet.org/build/manual/typescript-sdk/). Verify SDK behavior against the pinned dependencies and the running version. In particular, do not assume a documented point-to-point chat, server clock, arbitrary query API or cross-contract transaction exists.

**Interface freeze.** Use P02's checked-in protocols/world/v2/specification.md and its fixture version. Open orders by dependency depth then event ID. Stewarded orders by signed operator receipt index with actor continuity. A receipt never makes an Open trade final. On a Stewarded partition, a disconnected buyer has an uncommitted request, and only the connected orderer can close escrow. For all profiles compare roots over matching coverage and exclude animated positions. On v1 packet import always run the preserved v1 engine. Pin any schema-dependent assumptions in the task report.


## P00 · Integration lead and release boundaries

**Inputs** — Start here  
**Primary ownership** — docs/decisions, reports, integration branches, registry and generated release files  
**Required evidence** — FW-001

Prepare the release branch and coordinate delivery. Start with a clean baseline, protect saves and make every proposal independently testable. Own the integration of contracts/legacy-world/src/game.rs, contracts/legacy-world/src/lib.rs, contracts/legacy-world/src/contract.rs, contracts/legacy-world/src/browser.rs, packages/wasm-bindings/src/core.js, scripts/build/build.mjs, scripts/build/compile.sh and shared manifests. The copied source may have no Git metadata. In that case create an isolated working copy and record the SHA256SUMS file digest before editing.

### Execution sequence

1. Copy v1 to a read-only fixture outside the build output. Preserve artifacts/genesis/atlas as literal bytes including its lack of a trailing newline, both WASM modules, artifacts/keys/key, example map, rule sources and browser ABI. Verify every checksum. Record node, fdev, SDK, Rust, WASM target and compiler versions. Never store production identities in the fixture.
2. Create a decision record for each of the following decisions. Default Open, conditional Stewarded, v1 compatibility, one economy contract per atlas, independent presence, immutable game rule version, v2 saves in a new namespace, opt-in import and zero automatic public deployment. Explicitly document the choice between open rollback and trusted settlement before making gameplay depend on it.
3. Read ROADMAP.json. Start all tasks whose required handoffs have passed, subject to tool and user permissions. If working alone, implement those tasks sequentially. Keep P05 off by default for the product. For its local prototype add dependencies on P05 for the Stewarded portions of P06–P09, P13–P16. P05 defines the adapter contract and tests its own synthetic reducer without waiting on the production movement/economy modules.
4. Publish contracts for team integration first. P02 owns the canonical packet and result types. P03 exposes merge and recovery. P04 owns durable and presence transports. P06 exposes validated paths. P07 supplies permissions. P08 supplies atomic inventory operations. P10 and P11 return approved reward deltas through P08. P13 renders them. P09 must update its snapshot registry after P10/P11 add fields. Re-run the P09 suite before P13 closes.
5. Integrate in small batches. For every merge build native, browser and contract targets, run the same fixture log, compare normalized state hashes, preserve the smallest divergent fixture and revert that batch on mismatch. No downstream agent may silently redefine a packet or introduce a new authoritative clock.
6. Keep three release tiers distinct. Local alpha, restricted cooperative pilot and public candidate each get their own pass report. An internal pass does not authorize publication. Use an original project name and original or authorized assets only.

### Deliver and accept

Deliver docs/decisions, a module ownership table, the dependency ledger, integrated source, build manifest and one command to run the local gate. Each task has an owner, immutable input reference, dependency IDs, test reports and a rollback path. P00's setup milestone unblocks P01. P00 closes the release after P16. If a required input is unavailable, isolate the affected feature, keep unrelated work moving, and report precisely which release claim remains unverified.

### Acceptance fixtures for P00

| Case | Tier · profile | Exercise | Expected result | Evidence |
|---|---|---|---|---|
| FW-001 | local · both | Verify the unmodified input and assemble the dependency ledger | 57 archive entries match, isolated rollback fixture exists, no live secrets | checksum log and integration ledger |


---

## P01 · Reproduction, fixtures and budgets

**Inputs** — P00  
**Primary ownership** — tests/fixtures, tests/perf, scripts/bench, baseline evidence  
**Required evidence** — FW-002, FW-003

Reproduce the baseline and turn undocumented assumptions into fixtures before anyone optimizes the code. Inspect tests/rules.test.mjs, tests/node.mjs, tests/browser.py, contracts/legacy-world/src/terrain.rs and scripts/freenet/test-node.sh. Capture the original v1 tool output and report differences from the supplied evidence. Do not regenerate v1 artifacts until you have preserved them.

### Algorithm and workloads

1. Create a test-only identity provider and deterministic fixture generator. Never reuse its secrets for deployment. Store public packets or regenerate them from fixed disposable test vectors. Include the exact 41 signed packets from examples/Reed-Landing.json. On a fresh projection expect a hall at (−3,4), a portal to ember at (−2,7), one custom recipe and one open listing. Record the actual sorted state, outcome and inventory digests.
2. Cover 10, 100, 500, 2,000 and 10,000 actions. Use three workloads, a single linear name history, a branching world with 8 independent authors, and a realistic mix of 40% gathering/building, 25% farming/crafting, 20% purchases/cancellations and 15% governance/creation. Report attempted, valid, rejected and pending counts separately. Permit smaller runs after a measured stop limit. Never extrapolate an unrun case as a pass.
3. Split timing into signature generation, signature checks, input decoding, ordering, reducer, serialization, WASM boundary, JS commit, draw and network wait. Record what is actually observable. Run 3 warmups and 30 timed trials per affordable case, randomize workload order and store raw samples. Use sorted nearest rank ceil(p × n) − 1, zero based. Do not label five measurements as a meaningful p99.
4. Include stream-only tests for Here packets at 1, 8 and 32 actors. Record bytes sent, object allocations, peak RSS, WASM memory pages, event count, summary bytes, delta bytes, traffic during idle, work per mutation and reconnect time. State explicitly whether memory measurements include the compositor or node.
5. Stop a local test run at the first WASM trap, repeated timeout, 75% assigned RAM or the configured wall-time limit. Save the last successful and first failed scale. Preserve fixture, seed, toolchain, browser/GPU, OS and machine load.

### Acceptance

Produce machine-readable NDJSON, an analysis table and a reproducible local command. Run a negative control where the expected state digest is intentionally different and show that the comparison fails. Verify v1 node results distinguish one node with two sockets from two peers. Set the proposed reference budgets for approval by P00. Start with 8 users, 3 actual peers, 2,000 durable actions, p95 warm local action ≤50 ms, presence-only p95 ≤2 ms, cold interactive load ≤3 s on the recorded desktop and 60-second post-partition reconciliation at that workload. These are targets to measure, never silently loosen them.

### Acceptance fixtures for P01

| Case | Tier · profile | Exercise | Expected result | Evidence |
|---|---|---|---|---|
| FW-002 | local · both | Replay the Reed Landing v1 export | 41 applied, 0 rejected, one open listing, gateway at (-2,7) | fixture digest and root |
| FW-003 | local · both | Run baseline with deliberate mismatched expectation | Negative control fails and the correct baseline passes | test output and raw timing samples |


---

## P02 · Versioned protocol and reference reducer

**Inputs** — P01  
**Primary ownership** — contracts/legacy-world/src/v2/codec.rs, reference.rs, profile.rs, protocols/world/v2/specification.md  
**Required evidence** — FW-004, FW-005, FW-006, FW-007

Define v2 as a new codec and a slow, normative replay engine. Keep the old parser, domain, hashing and ordering intact for old saves. Inspect Packet::decode, Log::append, Log::view, profile::parse and Game::apply. Deliver both a prose wire spec and byte-exact golden vectors valid on Rust native, WASM and the JS signing bridge.

### Packet and identity

Derive profileId from canonical immutable rules, a unique atlas namespace, terrain version, policy, profile type and genesis digest. Derive a domain string from the profile ID and format version. Avoid a circular dependency on the final contract key. Keep the deployment manifest mapping profileId to actual WASM digest, parameters and fdev key. A rule change requires a new namespace. Separate intent, presence, moderation and steward receipt signing contexts.

Use a fixed-order UTF-8 JSON array for the v2 signed body. All durable numeric fields are bounded non-negative integers unless explicitly signed. Encode IDs as lowercase hex, counters as canonical unsigned decimal strings without leading zeroes, and fields with absence as null. Normalize allowed text to NFC before signing. Rust owns canonical bytes and returns them to the browser. Reject any incoming byte sequence that differs from canonical re-encoding. Use the established Ed25519 APIs, sign exact bytes, use a full SHA-256 body ID for new records and retain v1 IDs as tagged legacy references.

```text
[2, domain, author, seq, prevAuthor, basis, realm, actionTag, args]
seq starts at 1. prevAuthor is null for seq 1.
basis is null for a root or the durable ID observed at submission.
args is a typed array for the named action. No open-ended objects.
Result = Applied(effectIds) | Rejected(code) | Pending(missingIds)
```

Propose a 2,048-byte signed body cap and a 64-step route cap. Check raw bytes, nesting, allowed array lengths, numeric ranges, exact fields, key length, profile and encoding before expensive work. Bound error sizes. Limit individual packet syntax independently of arrival order. Keep transport chunking separate from valid-state merge semantics. A valid parent that arrives tomorrow must be able to activate a pending child.

### Reference algorithm

1. Authenticate before admitting a packet. Union by full ID. For equal canonical messages with alternate valid signatures use a deterministic bytewise tie break. Require equality of canonical body for one ID, otherwise surface a fatal integrity error.
2. Build a DAG from distinct non-null basis and prevAuthor references. Iterate a sorted ready set without recursion. Depth is one plus the largest parent depth, roots at one. Order by ascending (depth, ID). Distinguish missing dependencies from structurally invalid links. Pending packets reserve no goods. Do not let malformed dependency cycles hang a worker.
3. For each author keep the last consumed sequence and ID. For the next sequence require exact author continuity. The first chain-valid contender in canonical order consumes the sequence, including a gameplay rejection. A losing fork with the same seq has no effect. Descendants referencing a losing author link cannot skip to the winning branch. Basis conveys ordering only. Check prerequisites such as trade ownership in the reducer. Use explicit codes SEQ_CONFLICT, BAD_PREV, UNKNOWN_DEP, BAD_REALM and RULE_DENIED.
4. Evaluate a pure plan over the current world. Apply validated patches atomically. A rejected gameplay intent consumes only its protocol slot and diagnostics. Keep the accepted game root separate from the protocol root, which also covers rejected packets, unresolved dependencies and consumed sequence heads. Store presence outside both roots.
5. If a late contender changes the winning branch, re-evaluate dependents. Show the correction. Never silently re-sign a rejected command. Offer a user-reviewed retry from the current head with a new sequence.

### Acceptance

Publish schemas for each v1-equivalent action, routing metadata, new effects and errors. Test duplicate, wrong context, missing predecessor, author fork with descendants, branches with identical depth, concurrent cross-author buys, malformed field count, failed spend, decomposed Unicode and oversized inputs. Compare all permutations of four events, plus 1,000 seeded random traces. Verify equal roots, identical effects, no panics and unchanged legacy replay. Provide common APIs encodeIntent, decodeVerified, referenceReplay, plan, commit and stateRoots.

### Acceptance fixtures for P02

| Case | Tier · profile | Exercise | Expected result | Evidence |
|---|---|---|---|---|
| FW-004 | local · both | Send duplicate and wrong-context packets | Duplicates have one effect, unauthenticated input mutates nothing | native and WASM vectors |
| FW-005 | local · both | Swap four signed events in all 24 orders | One canonical result and zero unexplained item drift | permutation report |
| FW-006 | local · both | Two same-author seq 2 contenders each have seq 3 descendants | Only children extending the canonical author chain can apply | ordered IDs and outcomes |
| FW-007 | local · both | A child arrives before the parent, then after restart parent arrives | Pending survives, child executes at most once | restart trace |


---

## P03 · Incremental replay, summaries and state deltas

**Inputs** — P02  
**Primary ownership** — contracts/legacy-world/src/v2/index.rs, cache.rs, sync.rs, tests/convergence  
**Required evidence** — FW-008, FW-009, FW-010

Reduce replay and sync overhead while retaining P02 as the correctness oracle. Read contracts/legacy-world/src/lib.rs, contracts/legacy-world/src/contract.rs and contracts/legacy-world/src/browser.rs. Implement a browser-side materialized projection, a deterministic contract representation and a self-contained synchronization strategy. A Freenet contract call cannot depend on a previous process's memory cache.

### Incremental replay

Maintain verified[id], children[parent], missing[id], ordered[(depth,id)], orderIndex, actorHeads, outcomes and a prefix commitment for each cached block. Use a dependency work queue when parents appear. Cache verified signatures only for exact immutable bytes in the same domain. Build one canonical ordered ID sequence and locate the earliest difference from the previous sequence. A change of unresolved records alone still updates the durable packet root.

```text
common = longest_equal_prefix(oldOrder, nextOrder)
if common == len(oldOrder) then apply only nextOrder[common..]
else
    load latest locally verified checkpoint with length <= common
    require matching domain, reducer version and exact prefix digest
    replay every later item in nextOrder
rebuild pending metadata and protocol root
emit changes by stable ID, including removals and corrected outcomes
```

Start a local cache every 128 consumed records, maximum 8 cached projections, configurable by measured size. Use sorted per-author and per-tile indexes. Persist no raw secret in the cache. A stale or corrupt local checkpoint falls back to verified replay. A cache has no authority to remove the underlying open log. Never assume that the current tip proves an unchanged prefix.

### Freenet summaries and deltas

Partition durable IDs into 64 disjoint buckets by the first six digest bits. Each nonempty bucket commits to its sorted (id, packet digest) pairs, count and bucket number. Use fixed binary framing with version, profile and encoding mode. For tiny states send a compact sorted fingerprint list when it is smaller. For larger states send bucket commitments. If the peer root matches, emit zero bytes. Otherwise send only locally present packets absent from the exact small summary, or all local members of differing buckets. Empty or unknown summary requests full catch-up. An identical summary must never return a state-sized payload. Return enough data to converge via reciprocal joins. Include pending and rejected packets. Do not trust a summary as a validity proof. Benchmark sparse divergence and full divergence separately.

### Acceptance

Verify join laws, equivalent grouping of State, Delta and StateAndDelta, empty self-delta, missing buckets, signature tie differences, orphans invisible to gameplay, corrupted cache and history reordering. Compare to full replay after every prefix and during restore. Record actual contract decode and serialization costs separately. Test 1,000 fixed fault schedules and run fdev verify-merge on at least four captured states plus real transitions. Demonstrate a tail extension does not invoke the full browser reducer. For 2,000 records propose summary ≤3 KiB and report the worst delta. Keep the reference fallback if optimization fails. Never hide O(n) contract state I/O behind a browser timing claim.

### Acceptance fixtures for P03

| Case | Tier · profile | Exercise | Expected result | Evidence |
|---|---|---|---|---|
| FW-008 | local · both | Add late earlier branch before cached prefix | Cache invalidated and full replay root matches | cache hit and invalidation counters |
| FW-009 | local · both | Reconcile full, delta and combined update with empty peer and equal peer | Complete catchup, equal emits zero bytes, four merge laws hold | fdev output and delta unit tests |
| FW-010 | pilot · both | Benchmark 2000 durable records plus sparse divergence | Summary <=3072 bytes, report complete worst case delta | encoded byte sizes |


---

## P04 · Browser synchronization, presence and recovery

**Inputs** — P03  
**Primary ownership** — src/sync, packages/freenet-client/src/network.js, packages/world-client/src/store.js, contracts/legacy-world/src/presence, scripts/freenet/host-map.mjs  
**Required evidence** — FW-011, FW-012, FW-013, FW-014

Decouple high-frequency presence from durable game state and make lost acknowledgements recoverable. Start in packages/world-client/src/store.js, packages/freenet-client/src/network.js, contracts/legacy-world/src/browser.rs and scripts/freenet/host-map.mjs. Retain the v1 adapter for old saves. The current implementation replays the full log for Here and performs a full GET every 16 seconds. A pending orphan can escape the current persistence predicate.

### Durable synchronization

1. Define a transport interface with read, subscribe, send, close and reconnect generation. Preserve the full key returned by the initial GET for UPDATE. Fence every callback by connection generation, including onClose, pending GET, rejected sends, timeouts and delayed restore. On startup subscribe and cover the GET-to-subscribe gap with a second read. Buffer notifications while bootstrapping and deduplicate by authenticated ID.
2. Use a single writer per author and atlas. Serialize intent creation across tabs using a browser-supported lock or one elected writer plus a transactional compare-and-set. Fail closed for concurrent writes if safe coordination is unavailable. Persist signed bytes, ID, author head and outbox entry in one IndexedDB transaction before showing durable local success. Never use view.tip or history length to decide whether to persist. Handle storage denial explicitly with volatile mode and an export prompt.
3. State transitions are Draft → SavedLocal → Sent → TransportAck → ObservedInState. Track the independent reducer status Pending, Applied or Rejected. Mark a send timed out as unknown, then read and compare before retrying the exact same bytes. Delete outbox entries only on observed inclusion or explicitly quarantined terminal input error. A later rollback updates the journal even after inclusion.
4. Process batches by encoded byte count and per-packet cost. Back off with injected jitter between 0.5 and 30 seconds, cap in-flight batches at two and split invalid batches to identify individual bad records. Reconcile on reconnect, missing notifications, focus return or a measured health interval. Use only supported SDK operations. If no lightweight digest endpoint exists, rate-limit full GETs and measure them. Never claim constant bandwidth for an SDK that reads complete state.
5. Stream verified changes to a worker-backed projection when CSP permits. Provide a tested main-thread fallback. Map import is a preview with byte limits, domain validation, estimated changes, confirmation for shared publication and atomic commit or recovery. Edit host-map to validate the domain, save a temporary file, flush, atomically rename, keep one good predecessor and omit presence.

### Presence

Use a separately addressable presence contract per profile or a documented local-only fallback. An in-memory JS filter alone does not reduce Freenet contract replay. Sign a different context containing profile ID, author, monotonic per-author sample sequence, realm, quantized position, facing and visibility flag. Keep one maximum (sequence, packetId) per author. On reconnect read the current sequence before sending. Compare sequence and ID using canonical integer and byte ordering. A player can spoil their own presence stream only. Drop stale avatars locally 15 seconds after the last strictly newer sample, sweep at 1 Hz and never treat an old GET as fresh activity. No economic logic reads presence. Provide explicit opt-out and disclose the persistence of a last published sample. Disable this channel in public pilots until there is an actor capacity policy.

### Acceptance

Disconnect just before and after send. Reload, replay duplicate notifications, switch identities, resume a suspended tab, deny IndexedDB and inject a parent after saving an orphan. Verify no double spend, no false synced state and no lost signed packet after durable success. A presence-only update must perform zero durable replays, change neither durable root, emit no full world serialization and meet the P01 measured budget. Demonstrate recovery after 100 queued intents and a 60-second outage. Report both end-to-end latency and incremental CPU cost.

### Acceptance fixtures for P04

| Case | Tier · profile | Exercise | Expected result | Evidence |
|---|---|---|---|---|
| FW-011 | local · both | Lose ACK then reload durable identity | One spend, pending record resolves by observed inclusion | outbox trace |
| FW-012 | local · both | Disable IndexedDB and disconnect | Visible temporary status, map export and encrypted backup remain usable | browser session |
| FW-013 | pilot · both | Add Here at 2000 events under 8 actors | Zero durable replays, unchanged roots, p95 <=2 ms in recorded benchmark | timing series and root trace |
| FW-014 | pilot · both | Reconnect after queueing 100 intents and re-open a stale tab | No duplicate effect or stale socket write, outstanding failures visible | reconnect trace |


---

## P05 · Optional steward and signed settlement

**Inputs** — P03  
**Primary ownership** — services/steward, contracts/legacy-world/src/v2/steward, tests/steward  
**Required evidence** — FW-015, FW-016, FW-017

Implement the optional Stewarded prototype behind a different profile and build flag. Keep the default Open deployment independent. A steward is a trusted atlas operator who orders commands and can censor or equivocate. This component is a local experimental adapter. Do not put its private key into a browser, repository, contract, backup or CI fixture.

### Operating model

1. Bind the operator public key, rules version, membership policy, tick duration and initial root into the atlas profile. Use the existing Ed25519 libraries and separate contexts for player intent, operator receipt and checkpoint. Record the public trust statement on the join screen. Define a local test transport for requests and receipts. Document the real delivery path and its availability. Do not assume Freenet delivers private RPC or that an iframe can contact arbitrary endpoints.
2. Persist a write-ahead record of (epoch, index, previousReceiptId, intentId, actorSeq, tick, result, postRoot). Run a single writer per atlas with durable uniqueness constraints for (epoch,index), (author,seq) and intentId. Tick at 250 ms using monotonic elapsed time with bounded advancement, store the last tick and resume from it after restart. Never grant credit from client timestamps. On duplicated intent return the stored result. On same sequence with different bytes return a conflict. On sequence gap request the missing intent.
3. Use per-member FIFO queues and a rotating round-robin scheduler. Start with one action token per 4 ticks, a burst of 4 and a queue of 16 per slot. Charge costly commands more. Bound each scheduler turn. A quota limits a membership slot, not a human. Commit authorized state, tick, budget, event log and publication outbox atomically before sending the signed result. Recover unfinished sends with the same receipt bytes.
4. Hosted replay uses receipt index as the primary order, consecutive author chains and verified ticks. Do not mix the Open branch winner rule into this replica. Replay each receipt against its predecessor and the shared pure reducer. While offline show preview only. Refuse stale-epoch commands. Missing receipts trigger gap recovery, never skip a payment.
5. For a compact Freenet replica publish independently verifiable anchored bundles as specified by P09. Require a signature over the whole bundle descriptor. Define join as maximum of a fully verified deterministic total order on (epoch, endIndex, bundleId). Do not discard a newer valid value on arrival of an older value. A tie break is for byte convergence only. Detect same-index conflicting receipts or roots through local audit history and cross-observer checks. Freeze local spending, preserve both statements and require operator review. New clients with one branch cannot infer undisclosed forks.
6. Keep an explicit trust boundary. The latest certified base is an operator assertion. Verify the suffix using the same rules. A client wanting independent historical verification needs the archive. Ledger recovery must never run two active orderers. If the orderer or key is lost, preserve read access and use an explicitly approved successor atlas.

### Acceptance

Inject a crash before commit, after commit before reply and after publish. Test stale receipt, wrong key, duplicate request, signed conflicting decisions in a synthetic fixture, operator outage, sequence gap and a 120-second disconnect. No accepted duplicate settlement, client-minted time or silent change of profile. Deliver the local service, protocol vectors, restart procedure, resource measurements and a capacity ceiling. If a live transport cannot be verified, record Stewarded as local-only and block its public release.

### Acceptance fixtures for P05

| Case | Tier · profile | Exercise | Expected result | Evidence |
|---|---|---|---|---|
| FW-015 | local · stewarded | Crash immediately before and after operator database commit | Identical recorded receipt after retry or first valid commit, never two settlements | database recovery trace |
| FW-016 | pilot · stewarded | Simulate a conflicting signed index and stale epoch receipt | Freeze local spending and preserve evidence, old epoch rejected | conflict report |
| FW-017 | pilot · stewarded | Disconnect operator for 120 seconds | Preview only, explicit recovery, no unilateral finalization | service and client logs |


---

## P06 · Movement, reach, collision and action cost

**Inputs** — P02 (+ P05 in Stewarded)  
**Primary ownership** — contracts/legacy-world/src/v2/motion.rs, src/motion, tests/motion  
**Required evidence** — FW-018, FW-019, FW-020, FW-021

Make movement a deterministic input to actions. Read world bounds and slopes in contracts/legacy-world/src/terrain.rs, walk and goHome in packages/renderer-three/src/scene.js and the UI distance gate in apps/web/src/main.js. Preserve smooth camera prediction. Never move an authoritative avatar because a Here packet changed.

### Route algorithm

Use integer ground tiles for durable anchors and hundredths for rendered/interpolated positions. A new character starts at (0,8) in Haven. A spatial intent carries a starting anchor revision, run-length encoded directions and an action at a target tile. Include an explicit Move action for long journeys. Avoid a durable write for every animation frame.

1. Expand at most 64 unit steps. Reject invalid counts before allocation. Directions are N, E, S, W, NE, SE, SW, NW in that order. Reject a stale anchor or wrong realm. For each step check bounds before indexing, inspect world overrides, and reject diagonal corner cutting if either side is blocked. For dry steps allow height changes up to 4 eighths, unless a traversable ramp or bridge is present. Block closed structures. Make door interactions reachable from adjacent tiles. Allow resource interaction without entering a solid tile. Always retain a reachable spawn exit.
2. Each orthogonal step costs 100 units and each diagonal costs 142. Proposed multiplier is 2 in water and 1 on a bridge. Use octile A* for client routes with h = 100 × max(dx,dz) + 42 × min(dx,dz). Break ties by (f, h, z, x). Cap expansions at the tile count and return UNREACHABLE if necessary. Revalidate every step in Rust. Do not run a full path search inside every contract update.
3. Check reach with checked wide integers. For a target center require dx² + dz² ≤ 222² in hundredths. Check line of interaction through grid cells for solid obstacles. Apply it to Gather, Build, Remove, Tend, Reap, Home, Travel, Note and all local NPC actions. Home must target the reached tile. Recall is a signed transition to the nearest passable home neighbor with a deterministic tie break. Portal arrival uses a protected destination spawn. Recall and Return cannot mint items or escape an unresolved encounter without deterministic surrender.
4. Open uses an action-point budget, e.g. cap 3,200, explicit Rest replenishes 1,600, no trust in client timing. This is a rule about cost, not a real-time rate limiter. Stewarded optionally replaces refill with 100 units per 250 ms tick and a burst of 800, calculated from signed receipt ticks, with no simultaneous Rest refill. Preserve separate movement and action quotas.
5. Validate the entire route and action before commit. On failure discard movement, spend and effects. Reconcile client prediction to the last committed anchor and retry only on a new explicit action. A standalone Move can commit a partial journey as a separate event.

### Acceptance

Cover exact reach 222 and 223 units with unit-level vectors, out-of-bounds movement, diagonal obstruction, hill, water, bridge, blocked recall, home removed, stale path after construction, remote portal and route length 65. Verify equal endpoints under 30 and 120 Hz rendering. Show logical movement costs in Open and elapsed-tick limits in the optional profile. Record the data-volume cost of movement packets.

### Acceptance fixtures for P06

| Case | Tier · profile | Exercise | Expected result | Evidence |
|---|---|---|---|---|
| FW-018 | local · both | Use 222 and 223 hundredths of a tile with valid line of sight | 222 allowed, 223 denied, bag unchanged on failure | Rust boundary tests |
| FW-019 | local · both | Attempt blocked corner, invalid route and stale destination | Rejected action has no movement or inventory effect | movement vectors |
| FW-020 | local · both | Recall after a home tile becomes occupied | Deterministic safe landing or explicit no-safe-landing result | path trace |
| FW-021 | local · stewarded | Advance client clock with operator tick fixed | No extra movement or action credit | signed tick fixture |


---

## P07 · Identity, moderation and membership

**Inputs** — P02 (+ P05 in Stewarded)  
**Primary ownership** — contracts/legacy-world/src/v2/governance.rs, src/safety, packages/identity/src/passport.js, tests/governance  
**Required evidence** — FW-022, FW-023, FW-024

Build moderation that is honest about replicated public content. Review Action::Join, Law, Name, Note, Offer, Realm and Design, the rights of founders, and the current traveler import flow. Separate four permission scopes, namely personal preferences, village building access, atlas display policy and admission to an operator-controlled profile.

### Policy and identity

1. Define a permission matrix for visitor, resident, founder and appointed moderator. Give moderators no authority to transfer items, rewrite history, sign as a player or confiscate escrow. Separate LandAccess(open, members) from JoinPolicy(open, invite). An invite binds the nation, intended public key, unique ID and policy revision. Consume it exactly once. Leaving or removal revokes future access but preserves prior ownership. Specify how a removed member retrieves their own crops or dismantles a structure. Keep reservations and existing deals recoverable.
2. Personal mute and block are local preferences. Exclude them from replicated saves. Use a user-authored, redacted report export by default. Do not automatically upload complaints or personal evidence. Moderator actions are signed, scoped, versioned commands carrying subject ID, category, reason code, policy revision, decision ID and optional reversal reference. Require valid appointment at replay position. Track reversal history and permit appeals. Store avoidable free text locally.
3. Apply visibility decisions at render and search time, including miniplayer labels, journal, marketplace, imported map previews and notifications. Display a placeholder for hidden content while preserving title-independent settlement. Distinguish hide from delete. Historical bytes remain accessible. Do not promise erasure from peer copies. Escape all untrusted output, use text nodes, enforce byte and character limits, reject control characters and protect imports with strict size and schema limits.
4. Open permits pseudonyms and multiple keys. Use local filtering, authenticated per-author rules, one outstanding invite per target, capped open offers and publication costs. Limit state-bearing actions under an explicit profile. Avoid reputation from self-transfers. Stewarded may bind quotas to invited seats. Record the remaining Sybil exposure and never use a device fingerprint as proof of humanity.
5. Keep the v1 encrypted traveler reader. Validate file type, size, parameters and key functionality with established library operations before changing identity. Stage a restore, pause the old outbox, show the new public ID and outstanding claims, require confirmation, then commit. Wrong passwords or corrupt inputs leave the current identity untouched. Provide a backup reminder whenever storage is volatile. Do not log key material or encourage importing secrets into an untrusted site.

### Acceptance

Test outsider, former member, revoked moderator, expired policy revision, reused invitation, overlapping claims, hidden listing cancellation, appeal reversal, offline merge and persistent local block after reload. Confirm that changing a personal block does not change the world root. Verify two players with the same display name remain distinguishable. Confirm map export contains no encrypted traveler, private key, session cookie, personal report or unapproved telemetry. Deliver a moderation runbook with escalation, appeal, rollback and data-retention limits.

### Acceptance fixtures for P07

| Case | Tier · profile | Exercise | Expected result | Evidence |
|---|---|---|---|---|
| FW-022 | local · both | Try expired invite, revoked role and second use of one invite | Only authorized current role succeeds | permission matrix |
| FW-023 | local · both | Hide a listing and then cancel it | Seller refunded exactly once, personal filters have no effect on roots | policy trace |
| FW-024 | local · both | Restore with wrong passphrase or truncated file | Previously active identity and signed queue preserved | browser test |


---

## P08 · Conservation, farming and inter-realm trade

**Inputs** — P06, P07 (+ P05 in Stewarded)  
**Primary ownership** — contracts/legacy-world/src/v2/economy, tests/economy, content/economy/trade.json  
**Required evidence** — FW-025, FW-026, FW-027

Protect the resource economy through explicit accounting. Inspect game.rs pay, add, cleared, bag, Realm, Travel, Offer, Buy, Cancel, Reap and Design. In v1, crossing to a new high-yield realm with the same bag is allowed. Preserve that behavior in legacy playback. Define new rules for v2.

### Accounting and idempotence

1. Give each good a stable asset ID and economyGroup. Default player-created realms to their own group. Authored realms may share a group only when the immutable manifest explicitly permits it. Key bags, orders, recipes and escrow by group. Show parked items when a traveler crosses groups. Return makes the original bag visible. There is no implicit group transfer or exchange rate.
2. Model every operation as a validated list of debits and credits over Player, Escrow, Project, Source and Sink accounts. Aggregate duplicate ingredient lines first. Checked arithmetic must reject overflow and insufficient balances before committing any part. Equipment bonuses apply only to a tool in the active bag. Recipes use a bounded positive bill and create one unique, non-executable item class. Do not let arbitrary recipes output native materials or grant arbitrary abilities.
3. Use the event ID as a listing ID. Offer moves goods from owner to escrow. Buy finds an open listing, verifies realm, group, distinct buyer and sufficient payment, then atomically debits payment, credits seller, empties escrow to buyer and closes the order. Cancel returns the reserved goods once. Make delivery quests use the same settlement path. Preserve the terminal order ID or another proven anti-replay marker across checkpoints. Expire only by deterministic game transition or signed operator tick with one refund.
4. Unique gather ID = (realm, x, z, generation). Plant ID = building event ID. Require owner access on Tend and Reap. Use distinct care steps, an explicit cycle counter and a receipt keyed by (plantId, cycle). A second harvest of that cycle cannot succeed. Track the mill bonus once. Open can charge water and effort per action. Apply a separate signed-tick cooldown only in Stewarded. Do not rely on a browser timer.
5. For each asset and group verify closing player supply + escrow + project stores = opening supply + authorized mints − authorized burns. Treat transformation inputs as burns and outputs as mints. Reconcile loot, farm yield, mill bonuses, construction, community contributions, cancellations, migration and disconnects separately. Reject unexplained drift of even one unit.

### Numeric fixture and acceptance

Start seller A with 5 wood, B and C each with 2 stone. A offers 3 wood for 2 stone. After reservation A has 2 wood and escrow holds 3. If B wins, A ends with 2 wood and 2 stone, B has 3 wood and zero stone, C retains 2 stone. If cancel wins A recovers 5 wood and neither buyer pays. Replay every arrival order, duplicate the winning packet, test full-bag overflow, concurrent Reap, destroyed farm, stale generation and a fourfold-yield realm return. Run 10,000 seeded accounting traces with a shrinker. Deliver per-source and per-sink metrics, terminal escrow assertions and a balance report. Reward APIs for P10/P11 must require typed source receipts.

### Acceptance fixtures for P08

| Case | Tier · profile | Exercise | Expected result | Evidence |
|---|---|---|---|---|
| FW-025 | local · both | Race two buys and one cancel for 3 wood offered for 2 stone | Exactly one close, totals stay at 5 wood and 4 stone | inventory and escrow totals |
| FW-026 | local · both | Harvest a fourfold-yield custom realm then return to a restricted one | No restricted inventory inflation | group balance diff |
| FW-027 | pilot · both | Run 10000 seeded economy traces including duplicate crops and listings | No negative balances, unexplained mints or double refunds | seed list and shrunk failures |


---

## P09 · Checkpoints, archiving and migration

**Inputs** — P03, P08 (+ P05 in Stewarded)  
**Primary ownership** — contracts/legacy-world/src/v2/snapshot.rs, tools/migrate, scripts/restore, tests/migrations  
**Required evidence** — FW-028, FW-029, FW-030, FW-031

Implement recoverable checkpoints, backup rotation and intentional migration. Read contracts/legacy-world/src/contract.rs, scripts/freenet/atlas.mjs, scripts/freenet/host-map.mjs, the v1 export/import code and P03's prefix cache. A digest validates integrity relative to a chosen root. It cannot establish which concurrent past was globally final.

### Snapshot format and Open rules

1. Define SnapshotV2 with schema, profileId, atlas key, reducer ID, terrain version, source release and domain, epoch, canonical prefix length and digest, ordered game root, protocol root, sorted section directory, byte lengths, section digests, coverage descriptor and previous snapshot digest. Include anchor revisions, inventory groups, open escrow, closed-order receipts, actors and sequence heads, land, buildings, crops, cleared generations, custom definitions, progression, combat turns, project receipts, moderation policy, unresolved dependency references and all other state required to replay the suffix. Exclude private keys and transient avatars.
2. Separate canonical uncompressed bytes from optional file compression. Verify header, maximum compressed and decoded sizes, per-section bounds and hashes before deserializing or allocating large buffers. Stream archive input in bounded chunks. Use a standard codec with a measured WASM memory budget. Hash the canonical data, not compressor-dependent output. Use deterministic ordering for exported lists.
3. Open checkpoints are verified acceleration caches. Keep original signed inputs available. On prefix mismatch, invalidate affected checkpoints and replay the earliest changed suffix using P03. A peer can still send an earlier branch. Never promise irreversible in-place pruning in this profile. For capacity, provide a deliberate successor atlas with a signed or explicitly accepted genesis digest, public provenance and preserved archive. The old atlas remains independent, including later writes. Never merge these writes automatically. Document the unsupported unlimited-open-history case as a release blocker.
4. For Stewarded only, implement certified base plus bounded suffix. Require a profile-pinned operator signature over epoch, coverage, base root, end index, previous anchor, end root and rules version. Verify the exact suffix in index order. Use signed, independently verifiable bundles and the P05 join rule. On 256 receipts or measured size threshold, snapshot at a committed boundary, verify a fresh restore, verify two independently stored archive copies and publish the new signed base before deleting covered local hot segments. Keep two prior bundles. Preserve sequence fences and closed claims. Reject stale-epoch replay. Warn that valid snapshots still grow with world state. If no trusted operator, fall back to Open rules.

### Migration algorithm

Read a v1 export in a clean, version-pinned legacy engine. Verify domain and every signature. Compute the legacy view and classify pending, rejected and applied events. Refuse a silent cut across unresolved inputs. Dry-run an explicit mapping of stable IDs, terrain rules, balances, homes, land, nation roles, custom recipes, portal targets, open orders and escrow. Preserve legacy IDs in a tagged namespace. Treat existing inventory as a distinct legacy economy group. Never re-sign another player's old intent. Never silently mint one copy of a bag per realm. Generate a diff with unmappable objects and require a reviewed resolution. Build new genesis bound to the migration report and root. Do not let a migrated client import its old history again as fresh v2 actions.

### Acceptance

Prove reference replay and restore-plus-suffix agree on roots, owner counts, total supply and escrow. Test a late parent, truncated file, corrupted section, decompression limit, interrupted rename, wrong atlas, missing archive, stale backup, double migration, lost service and rollback. Rerun after P10 and P11. Restore Reed Landing with all 41 intents and verify the open offer. Migration must be idempotent or fail before writing. Provide dry-run, verify, restore and explicit cutover commands. Keep the legacy save and active release unchanged on failure. A rollback after new writes requires a reconciliation report, never a silent pointer rewind.

### Acceptance fixtures for P09

| Case | Tier · profile | Exercise | Expected result | Evidence |
|---|---|---|---|---|
| FW-028 | local · both | Migrate legacy map twice including open offer | Identical genesis or clean refusal, all claims reconciled, legacy file unchanged | migration diff |
| FW-029 | local · both | Truncate an archive and interrupt atomic replacement | No activation of invalid archive, previous good copy available | restore log |
| FW-030 | pilot · open | Receive an old branch after acceleration cache creation | Original log recoverable, projection equals reference, no blind pruning | replay digest |
| FW-031 | pilot · stewarded | Restore certified bundle and deliver covered records again | Zero replayed payouts, missing archive prevents local deletion | certification and restore logs |


---

## P10 · NPCs and cooperative encounters

**Inputs** — P08  
**Primary ownership** — contracts/legacy-world/src/v2/encounter, src/encounters, content/encounters, tests/encounters  
**Required evidence** — FW-032, FW-033

Create a peaceful cooperative adventure with optional tactical PvE. Retain the building game as a complete route. Design original characters, names, meshes, sounds and encounters. Use the existing isles and low-poly art. Do not introduce real-time frame updates into the economy contract.

### Playable slice

Add a harbor guide who teaches gathering, a gardener who unlocks seed projects and a cartographer who directs players to an optional ruin. Implement three original opponents with distinct telegraphs, one multi-stage guardian, three biome encounters and a peaceful alternative that yields equivalent story access. Keep cosmetic wildlife client-side. Make interactive NPC locations reproducible from the immutable seed and content version with deterministic fallback if a spawn tile is blocked.

### Turn and encounter algorithm

1. Encounter ID = (profile, realm, site, generation). Enter with a valid P06 path. Lock a party of 1–4 willing members. Action set is Strike, Guard, Mend, Assist and Retreat. The accepted manifest contains participants, stats, difficulty, drop table and content version. No world inventory effects depend on local animation.
2. Use state transitions Dormant → Telegraph → Collect → Resolve → Reward or Retreat → Closed. Collect at most one choice per participant per turn. Resolve on all active choices. For Open offer a unanimous continue vote among remaining players after a voluntary withdrawal. A participant can always withdraw. If an absent player blocks progress, allow each remaining player to exit without rewards or item loss beyond already committed spends, then form a new run under a new ID. Never close a turn based on a peer's browser timeout. In Stewarded only, an announced deadline in receipt ticks may assign Guard to missing participants.
3. Choose enemy behavior from a deterministic state machine. Target by highest threat then lowest actor ID. Telegraph before choices, resolve Guard, Mend, Assist, strikes, enemy action and status decay in fixed order. Sort same-phase actions by actor ID. Start with 12 player HP, attack 5, enemy armor 2 and Guard halving incoming damage rounded up. A strike deals max(1, attack + assist − armor). Clamp HP to [0,maxHP]. A defeated enemy deals no later damage that turn. Cap combat at 20 turns, then retreat. Publish any balance change with golden vectors.
4. Use a fixed seed, encounter identity, turn and purpose tag for reproducible content selection. Outcomes are predictable. Never market them as secure randomness. Make rewardId unique per (encounter, participant, reward slot). Issue via P08 only after a valid termination. Reject repeat claims and parallel participation in incompatible runs. Persist intermediate state and deterministic surrender on incompatible travel.

### Acceptance

Prove 5 attack minus 2 armor deals 3, Guard turns 5 incoming into 3, duplicate Strike has one effect, a disconnected player can rejoin the same turn, an abandoned party can leave and no partial loss can award a boss reward. Compare replay across native Rust and browser WASM including different animation frame rates. Include controls, keyboard focus, text alternatives to color telegraphs, concise tutorial, fail/retry flow and an end-to-end quest from a guide through a completed encounter into the journal.

### Acceptance fixtures for P10

| Case | Tier · profile | Exercise | Expected result | Evidence |
|---|---|---|---|---|
| FW-032 | local · both | Resolve Guard on 5 damage and duplicate a winning turn | 3 damage taken and exactly one reward receipt | encounter vector |
| FW-033 | local · both | Member disappears while party waits | Remaining players can exit without deadlock or unearned reward | rejoin and retreat trace |


---

## P11 · Progression, seasons and community goals

**Inputs** — P10  
**Primary ownership** — contracts/legacy-world/src/v2/progression, content/seasons, tests/progression  
**Required evidence** — FW-034, FW-035, FW-036

Implement reasons to return after the first hut. Build three non-exclusive paths, Explorer, Builder and Cultivator. Support solo and co-op. Avoid mandatory combat, irreversible class selection, paid advantage and daily streak penalties.

### Progression model

1. Consume typed effects from applied commands only. Derive XP from first distinct actions within a scope, e.g. discover a unique landmark +10, complete a unique building type +15, harvest a distinct crop cycle +5 up to the configured per-project cap, finish a project stage +30. A self-trade, renamed object, demolition loop or rejected move grants zero XP. Use unique (season, actor, milestone, source) receipts. Rebuild progression when replay changes the winner.
2. Define totalXP(L) = 25 × L × (L − 1), levels 1–10. Find the largest reached level using checked integer comparisons. Level 2 begins at 50, level 3 at 150, level 10 at 2,250. Unlock one recipe, decoration or exploration affordance per tier. Never grant unbounded yield multipliers. Provide a spreadsheet-free balance simulation proving each path can meet the thresholds with the proposed caps.
3. Create a versioned quest DAG with 12 authored quests, including a 5-step first session, 3 optional cooperative projects, a restoration ending and a peaceful route. Validate unique IDs, known prerequisites, satisfiable recipe costs, reachability and acyclicity with Kahn's algorithm. Reject a cycle before publishing. Every quest specifies start condition, target, progress reducer, completion receipt, localized strings and recovery behavior.
4. First community project requires 30 wood and 15 stone. Reserve min(requested, available, remaining). Debit only the accepted amount. Complete once when both targets are met. If only two wood are needed and two players send five each, only two total are debited and nobody loses the excess. On cancellation refund once per recorded receipt. Use P08 escrow and record visibility even after a member leaves.
5. Advance Open seasons via a manifest-defined objective count and explicit season transition. Stewarded may use certified epochs. Keep permanent homes, land, inventory, creator attribution and accessibility settings across seasons. Never reset them to manufacture retention. Provide repeatable expeditions and a contribution memorial. A content update must preserve active quest IDs or include a migration.

### Acceptance

Deliver content manifests, validation CLI, narrative and reward table, integration tests for level boundaries, exact contribution, simultaneous final donations, cancellation, invalidation after merge and reward conservation. Demonstrate separate starter-to-ending traces for builder-only, mixed co-op and combat paths. Test one episode with the steward unavailable. Measure first meaningful choice, first hut, late-game material cost and voluntary return in a consented playtest. Simulated traces do not count as human retention data.

### Acceptance fixtures for P11

| Case | Tier · profile | Exercise | Expected result | Evidence |
|---|---|---|---|---|
| FW-034 | local · both | Test XP at 49, 50, 149, 150 and 2250 | Levels 1, 2, 2, 3 and 10 respectively | threshold tests |
| FW-035 | local · both | Two players offer five wood when only two are needed | Only two total debited and one stage completion | project ledger |
| FW-036 | pilot · both | Play builder-only and co-op quest arcs | Both reach an ending, no mandatory combat or inaccessible unlock | playthrough recordings or traces |


---

## P12 · Rendering, mobile and accessibility

**Inputs** — P01  
**Primary ownership** — packages/renderer-three/src/scene.js, packages/renderer-three/src/art.js, src/render, tests/render  
**Required evidence** — FW-037, FW-038, FW-039

Profile the shipped renderer before changing art. Inspect scene.js set, populate, houses, drawMap, walk, draw and goHome, art.js Batch and clear, world.css, the game canvas and touch controls. Keep the standalone single-file release and the hosted CSP-constrained build operational.

### Rendering algorithm

1. Record cold load, warm load, shader compilation, draw calls, visible triangles, memory, long tasks, input delay and frame-time percentiles for spawn, full town, ocean, portal transitions and 8 travelers. Run a fixed route for 60 seconds after warmup with at least three repetitions. Record resolution, DPR, renderer, OS, GPU, browser and thermal conditions. Label software rendering separately.
2. Bucket tiles into 16 × 16 chunks using floor((tile + 72) / 16). Reuse instance buffers per shape/material/chunk. Maintain tile-to-instance lookup, swap-delete and update the moved index. Rebuild only dirty chunks and neighboring seam cells. Replace JSON.stringify of world collections with changed tile IDs and stable revisions. Keep collision truth in P06. Never make low graphics settings alter gameplay.
3. Start with near full detail inside 16 tiles, simplified trees to 48 and impostors beyond. Use 2-tile hysteresis, frustum culling and an allocation budget per frame. Draw shadows only for nearby objects and refresh when actors, sun or shadow-casting tiles change. Schedule geometry work in ≤4 ms slices. Dispose replaced GPU resources, including dynamic materials, on realm changes. Recover from context loss without losing unsent actions.
4. Track a rolling 120-frame window. Drop one quality level after two consecutive windows over budget. Raise once after five windows below 75% of budget. Wait at least five seconds between changes. Decrease shadow resolution then DPR then foliage. Respect manual override. Provide reduced motion, remappable keys, keyboard alternatives, touch targets ≥44 CSS px, visible focus and a menu layout with no clipped controls at 360 × 740 and 740 × 360.
5. Test software Chromium for functionality, a physical midrange Android, mobile Safari on a physical iPhone, desktop integrated graphics and the user's GTX 1650 Max-Q class if accessible. Report absent devices as UNTESTED. Never infer real mobile performance from a narrow desktop viewport.

### Acceptance

Proposed p95 frame budgets are 20 ms at 1080p desktop and 33.3 ms at mobile low quality, with p99 reported separately. Require p95 interaction-to-feedback ≤100 ms and no monotonic live mesh increase after 20 realm switches. A presence update changes no static chunk. One edit changes one chunk plus only required neighbors. Capture repeatable traces, before/after images, source-level hotspots and the actual quality fallback used. If budgets fail, keep a measured supported-device list.

### Acceptance fixtures for P12

| Case | Tier · profile | Exercise | Expected result | Evidence |
|---|---|---|---|---|
| FW-037 | local · both | Send presence then edit one tile | No static chunk rebuilt for presence, only dirty region for edit | invalidation counters |
| FW-038 | pilot · both | Run 20 realm switches on supported desktop GPU | No monotonic mesh growth and p95 frame <=20 ms at 1080p | renderer statistics |
| FW-039 | broad · both | Test physical Android and iPhone for mobile support | p95 <=33.3 ms on low quality, usable touch controls, no clipped menus | device-specific recordings and metrics |


---

## P13 · Playable integration and save UX

**Inputs** — P04, P09, P11, P12 (+ P05 in Stewarded)  
**Primary ownership** — apps/web/src/main.js, apps/web/index.html, apps/web/src/styles/world.css, src/ui, tests/browser-v2  
**Required evidence** — FW-040, FW-041

Integrate the P04–P12 modules into a coherent game. Inspect apps/web/src/main.js prompt, doAction, render, open, update and the standalone build. Coordinate central entry points with P00. Use explicit state machines and one UI action adapter. Keep English and Vietnamese strings outside reducer logic, including translated errors.

### Player journey

1. Offer Continue solo, Open shared atlas, Restore traveler and Try Reed Landing. The sample starts in an isolated fresh profile by default. Never merge it into a live economy automatically. Show the selected profile, operator trust, privacy, save durability and public visibility before joining. A browser without a reachable node still plays solo.
2. Introduce a one-screen goal with three reachable steps. Gather wood, craft planks and build a hut. If another player emptied the spawn, use the nearest reachable alternatives or a renewable starter activity. Let the player choose the next goal among farming, trading, creating a blueprint and exploring a ruin. Preserve movement when a menu is closed and cancel stale click targets after teleport.
3. Surface identity, group inventory, parked items, movement cost, available actions, phase, order status, save state and help. Separate predicted counts from confirmed availability. A blocked action must explain why and how to recover. Store stable IDs for trade selection rather than list indices. Never leave an enabled buy button after its listing disappears.
4. Render a correction by comparing old/new outcomes by ID. Show what changed, e.g. “Another player harvested this tree first. Your hut needs two more planks.” Do not silently repeat a purchase or erase the draft. Provide a journal link to the originating action, retry only after consent, and preserve typed forms when other players update the world.
5. Restore world and traveler independently. Confirm identity and profile match before enabling spends. On denied persistent storage, show a persistent temporary-session label and backup action. Include a portable encrypted identity round trip and map preview. Announce unsent actions with an accessible live region. Reset pending camera, peer labels, draft offers and selection on profile change.

### Acceptance

Run standalone and actual signed-container tests. Prove from fresh profiles that two clients see a harvest, a field can be watered, a hut can be built and recalled, an invited member can build, a concurrent purchase closes once, a custom item can be placed, a portal correctly parks restricted assets, a quest and one encounter finish and an old traveler restores. Exercise the same scripted journey with keyboard only and at a mobile viewport, plus manual physical-device evidence when available. Persist a conflicting packet across reload. Test storage denial, failed restore, offline/online, locale change and back/forward cache. Deliver a 10-minute playtest script, results and known limitations.

### Acceptance fixtures for P13

| Case | Tier · profile | Exercise | Expected result | Evidence |
|---|---|---|---|---|
| FW-040 | local · both | Play solo and signed web UI in two independent profiles | Harvest, home, barter, portal, quest, traveler recovery and consent flows pass | browser test report |
| FW-041 | pilot · both | Repeat starter world after spawn resources depleted | Reach a renewable or reachable alternative without a reset | playtest trace |


---

## P14 · Multi-node, partitions and capacity

**Inputs** — P13 (+ P05 in Stewarded)  
**Primary ownership** — tests/lab, scripts/lab, verification/reports/perf  
**Required evidence** — FW-042, FW-043, FW-044, FW-045

Build an authorized private network lab and capacity harness. Read scripts/freenet/node.sh, scripts/freenet/test-node.sh, tests/node.mjs and scripts/freenet/host-map.mjs. The existing local test uses two SDK connections to one node. That proves a different property from peer replication.

### Lab and workload

1. Provide a model test using shuffled, duplicated, delayed and lost batches with deterministic seeds. Then a separate lab uses three independent real Freenet peers A, B and C, each with unique node identity, config, data and log directories, transport address and loopback control port. Inspect the installed version's help and supported simulation or private bootstrap configuration. Do not invent flags. Three local-only processes do not constitute a network. If private peering is unavailable, preserve the model results and mark the peer test BLOCKED.
2. Run only on owned isolated infrastructure. Prohibit public bootstrap, public load and third-party test targets. Verify topology before writing. Publish an empty synthetic atlas once at A. B and C must fetch it through the peer network. Keep clients in isolated profiles with separate IndexedDB and no shared BroadcastChannel. Capture sanitized peer identity aliases, connection evidence, action IDs and roots.
3. Execute the deterministic scenarios in verification/acceptance/acceptance.csv. Establish equal initial roots. Split A from B+C for 60 seconds using the lab controller. Have A and B compete for the same tree and listing, and C deliver a dependent action first. Restore links, stop new writes and wait for equal durable roots, order status, supply and unresolved IDs. Require three identical observations five seconds apart. Record the first time equality holds through the final observation. Kill and restart B from disk. Join a fresh replacement without file transfer.
4. Load profile for the private lab only. Start at 1 actor, then 8, 16 and 32, each with 60 s warmup, 5 minutes steady traffic, 60 s recovery. Each actor begins at 0.1 durable intents per second and 0.5 presence samples per second. Include active and idle clients, staggered reconnects and real WebSocket traffic. Use closed-loop backpressure, log offered, sent, observed, applied and rejected counts. Stop on a safety threshold from P01. Measure latency with harness monotonic timestamps, never subtract unsynchronized machine clocks.
5. Measure p50/p95/p99 for observation and quiescent convergence, bytes transferred by channel, CPU, RSS, WASM pages, state bytes, queue depth, retries, loss, rollbacks, client FPS and restore time. Compare no-presence versus presence runs. Capacity is the highest tested passing level across three repetitions. If 8 users fail, do not claim an 8-player pilot. Include compute hours, egress and storage per supervisor/day with user-provided prices or symbolic unit costs.

### Acceptance

Save the scenario seed, tool versions, topology evidence, per-actor outcome trace, integrity checks and cleanup routine. Require zero unexplained supply drift, duplicate rewards, silently lost durable submissions or root divergence after recovery. Proposed p95 local-peer observation ≤3 s under the 8-user profile and stable convergence ≤60 s after healing with a 120 s hard timeout. A planned WAN pilot on independent owner-controlled hosts requires separate explicit authorization. No WAN or physical-device pass from simulations.

### Acceptance fixtures for P14

| Case | Tier · profile | Exercise | Expected result | Evidence |
|---|---|---|---|---|
| FW-042 | pilot · both | Verify A B C as peers on isolated private network | Distinct node identities, shared state transferred over actual peer links | topology and transfer evidence |
| FW-043 | pilot · both | Partition A for 60 seconds, race two purchases, restore links | One settlement, equal roots within 60 seconds of healing, three stable samples | per-peer timeline |
| FW-044 | pilot · both | 8 actors on 3 nodes, 3 repetitions of steady load | p95 warm action <=50 ms, peer observation <=3 s, load <=3 s, no unexplained loss | hardware profile and raw reports |
| FW-045 | canary · both | Run separately authorized multi-host WAN pilot on owned private infrastructure | No invalid settlements, bounded resync, project thresholds documented | authorization and sanitized WAN report |


---

## P15 · Independent release review

**Inputs** — P13 (+ P05 in Stewarded)  
**Primary ownership** — verification/reports/security, tests/regression, dependency inventory  
**Required evidence** — FW-046, FW-047, FW-048

Independently review the release as a defensive code and configuration audit. Work on the supplied repository and synthetic fixtures in an isolated environment. Do not probe third-party nodes, use real credentials, alter public infrastructure or claim an external professional audit.

### Review plan

1. Diagram data paths and trust boundaries for browser, shell, local node, replica, operator, archive, content authors and restore flows. For each sensitive operation list identity, authorization, validated fields, resource limit, persistence, rollback and audit evidence. Document controls that rely on a trusted operator.
2. Inspect all new entry points for bounded parsing, checked arithmetic, missing fields, unsigned state replacement, rendering of untrusted content, catastrophic resource growth and accidental data leaks. Use controlled regression fixtures for denied permissions, malformed saves and invalid transitions. Verify the existing signature and Web Crypto integration against known-good library behavior. Keep cleartext private keys, passphrases, cookies, node data, seed identities and raw position traces out of reports and release packages.
3. Review session backup and restore under storage denial and crash between phases. Verify old identity preservation, appropriate sandbox restrictions, absence of unexpected network destinations, origin handling, loopback-only control ports and safe defaults for public flags. Check that filtering content does not erase escrow obligations. Confirm the renderer and observer both reject wrong-domain imports.
4. Check dependencies, source provenance, third-party notices, lockfiles, release hashes and installer artifact checks. Prove the distributed browser and contract were built against the same game rules. Validate signer key separation and no auto-publish as part of tests or installation. Document which checks could not be run offline.
5. Use severity based on actual impact. Critical includes unauthorized inventory duplication, exposed traveler secrets or arbitrary accepted state replacement. High includes irrecoverable valid save loss, persistent replica divergence or unbounded processing that prevents recovery within the supported workload. For each issue give affected component, evidence, impact, repair owner, regression assertion and retest result. Report residual fairness, censorship, privacy and availability risks separately.

### Acceptance

Deliver verification/reports/security/REVIEW.md, an inventory of data retained and a machine-readable issue ledger. An agent review alone cannot satisfy an independent external audit requirement. Block public release on any unresolved critical or high issue, unreviewed profile change, lack of key recovery, or absence of a verified resource envelope. Verify fixes using clean builds and update the evidence instead of closing by assertion.

### Acceptance fixtures for P15

| Case | Tier · profile | Exercise | Expected result | Evidence |
|---|---|---|---|---|
| FW-046 | pilot · both | Review credentials, permissions, replay and export separation | Zero unresolved critical or high findings on release candidate | issue ledger and retest |
| FW-047 | canary · both | Review admission, history limits and availability | Proven admission and capacity envelope or NO-GO for public write access | written risk assessment |
| FW-048 | broad · both | Complete independent external security review for public release | Critical and high findings resolved, residual risks disclosed and accepted | review signoff and regression report |


---

## P16 · Release engineering and pilot decision

**Inputs** — P14, P15 (+ P05 in Stewarded)  
**Primary ownership** — scripts/release, docs/runbooks, verification/reports/release, evidence manifest  
**Required evidence** — FW-049, FW-050, FW-051, FW-052

Act as release engineer. Consume P14 and P15 evidence, validate build identity and prepare a staged decision. No actual public publication or live internet test is authorized by this prompt. Do not infer permission from an earlier local node test. Keep the last known good client, authoritative data and signing identities recoverable.

### Release procedure

1. From a fresh checkout, pin Rust, target, Node, lockfiles and installed Freenet tools. Produce two clean builds. Compare artifact digests or document the exact non-reproducible component and hold publication if it changes the expected contract ID. Check contract exports, fdev-derived ID, parameters, UI embedding, realm policy, versioned profile, JS bundle and standalone launch. Generate checksums after assembly. Exclude target, node_modules, local executables, .git, private identity files and logs with secrets.
2. Stage a disposable local node with isolated folders and port. Publish the game and website only there. Script the initial visit, duplicate order, lost connection, data export, restart, third profile restore, old-client compatibility and failed upgrade recovery. Verify the read-only subscriber fetches data by contract identity. Compare total balances and escrow before and after recovery.
3. Draft a WAN test ticket naming the participants, machines, time window, data class, permitted actions, spend ceiling, stop rules, backup owner, public visibility, escalation contact and explicit approval reference. Distinguish a private multi-host lab, a low-volume public canary and broad publication. Keep all stress testing confined to the private lab. If approval is absent, ship the ticket and mark external steps UNTESTED.
4. For a separately approved canary, use a unique empty synthetic atlas and disposable identity. Confirm origin and address mapping from each authorized host. Verify exchange of one signed note, one legal trade, reconnect and read-only recovery. Observe capacity alerts. Do not migrate production saves, expose node control ports or publish sensitive content. Record the website identifier and distinct data contract ID. Stop on data corruption, exposure, divergent roots or unsupported node behavior.
5. Rollback is explicit. Stop promotion, pause steward writes where supported, warn users, preserve both histories, restore the previous trusted UI, retain exports and migrate only after a reviewed diff. Open replicas can continue writing after the official client stops. Do not promise deletion or revocation of already replicated data. Define who can sign a successor site and how players verify it.
6. Package source, built solo game, contract, fixtures, checksums, operator guide, Vietnamese player guide, migration and recovery instructions, consent statement, support process, change log, evidence and limits.

### Gate algorithm

For every required scenario match the build digest, profile, environment and evidence artifact. PASS requires actual assertions and no conflicting evidence. FAIL, BLOCKED and UNTESTED are distinct. An optional branch can be N/A only when omitted and unreachable. A missing result is UNTESTED. The most restrictive required outcome wins. Issue separate decisions for Local, Private pilot, Public canary and Broad release. Require explicit authorization in addition to technical eligibility for any external action. Default to NO-GO when evidence is missing. Deliver verification/reports/release/DECISION.md with gate-by-gate evidence, unresolved risks, maximum demonstrated player count and owner for each next step.

### Acceptance fixtures for P16

| Case | Tier · profile | Exercise | Expected result | Evidence |
|---|---|---|---|---|
| FW-049 | local · both | Build twice in clean directories and restore after node restart | Matching release identity, verified module exports, restored durable root | build manifests and restore trace |
| FW-050 | pilot · both | Exercise rollback after new writes | Both branches retained, reconciliation report and owner recorded | rollback rehearsal |
| FW-051 | canary · both | Approve exact canary scope and recovery contact | Explicit separate approval with stop rules, current build ID and time window | approval reference, no secrets |
| FW-052 | broad · both | Complete the previously authorized canary and obtain broad-release decision | No unexplained divergence, owners approve separate broad release | canary results and decision record |
