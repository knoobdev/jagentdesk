# Phát hành v0.12.10

## Kết quả cần đạt

Tiếp tục yêu cầu phát hành đã được duyệt trong agent `842cff9d-17f9-4c12-abfe-46e569dcddaa`: phát hành phần đã gộp trên `release/v0.12.10`, không thêm thử nghiệm Zod đang nằm trong stash.

## Trạng thái khôi phục

- Điểm tiếp quản: `97e03c04b`; bốn nhánh vòng hai đã gộp, chưa có tag.
- Đã tăng root, 12 workspace và lockfile lên `0.12.10`; ghi chú ở `docs/releases/v0.12.10.md`.
- Lint 287 file code thay đổi: qua. Lint toàn repo: 260 lỗi ở 25 file ngoài phạm vi thay đổi.
- Protocol validation: 28 test qua; client đổi provider: 2 test qua; app đổi provider: 5 test qua, Chromium: 8 test qua; failover: 29 test qua.
- Server exports và session ledger qua; nhóm AgentManager có 18 lỗi. Chạy cùng nhóm trên worktree baseline `v0.12.9` cũng có 18 lỗi; đã đối chiếu tên test: không có lỗi mới hoặc lỗi biến mất.
- Build server đã qua (exit 0); postinstall áp toàn bộ patch thành công (exit 0). Full `npm run typecheck` đã qua (exit 0).

## Phát hành đã xác nhận

- Commit phát hành: `8cc1f252434814fbe57e75b049f14b6b3edd4811`.
- Đã đẩy atomic nhánh `main`, `release/v0.12.10` và tag annotated `v0.12.10`; kiểm tra remote xác nhận tag trỏ đúng commit.
- [GitHub release](https://github.com/knoobdev/jagentdesk/releases/tag/v0.12.10) đã công bố (`isDraft: false`), có release notes; chưa đặt làm latest trong khi bộ cài đang build.
- [Release workflow](https://github.com/knoobdev/jagentdesk/actions/runs/46838048213), [Device agent](https://github.com/knoobdev/jagentdesk/actions/runs/46838048461), [Device agent Android](https://github.com/knoobdev/jagentdesk/actions/runs/46838048186): đã xác nhận đang chạy. Lúc kiểm tra, release chưa có asset.
- Browser guard cần tải Chromium headless shell trước khi chạy; sau khi cài, 8 test đều qua.

## Các bước còn lại

Theo dõi ba workflow, kiểm tra các bộ cài đã đính kèm và chỉ đánh dấu latest sau khi xác minh asset. Chưa có bằng chứng build CI thành công; plan giữ active cho đến khi có kết quả đó.

## Giới hạn và khôi phục

Không chạy lại full benchmark; số quick bench hiện có đi trước vòng tối ưu cuối. Không tuyên bố toàn bộ test xanh.
Không sửa hoặc xoá stash. Không force-push hoặc di chuyển tag đã công bố. Nếu CI lỗi, giữ nguyên tag để chẩn đoán và sửa theo bằng chứng.
Worktree baseline `/tmp/jagentdesk-v0129-release-check` chỉ dùng đối chiếu, không thay thế repo phát hành.
