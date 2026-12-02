# Phát hành v0.12.10

## Kết quả cần đạt

Tiếp tục yêu cầu phát hành đã được duyệt trong agent `842cff9d-17f9-4c12-abfe-46e569dcddaa`: phát hành phần đã gộp trên `release/v0.12.10`, không thêm thử nghiệm Zod đang nằm trong stash.

## Trạng thái khôi phục

- Điểm tiếp quản: `97e03c04b`; bốn nhánh vòng hai đã gộp, chưa có tag.
- Đã tăng root, 12 workspace và lockfile lên `0.12.10`; ghi chú ở `docs/releases/v0.12.10.md`.
- Lint 287 file code thay đổi: qua. Lint toàn repo: 260 lỗi ở 25 file ngoài phạm vi thay đổi.
- Protocol validation: 28 test qua; client đổi provider: 2 test qua; app đổi provider: 5 test qua, Chromium: 8 test qua; failover: 29 test qua.
- Server exports và session ledger qua; nhóm AgentManager có 18 lỗi. Chạy cùng nhóm trên worktree baseline `v0.12.9` cũng có 18 lỗi; đã đối chiếu tên test: không có lỗi mới hoặc lỗi biến mất.
- Build server đã qua (exit 0); postinstall áp toàn bộ patch thành công (exit 0). Full `npm run typecheck` đã qua (exit 0); chưa đẩy tag.

## Các bước còn lại

1. Xác nhận kết quả build/typecheck và đối chiếu lỗi baseline.
2. Kiểm tra version, lockfile, định dạng và diff; commit metadata phát hành.
3. Đẩy nhánh và tag `v0.12.10`, kiểm tra workflow Release; cập nhật ghi chú GitHub.
4. Ghi lại bằng chứng, trạng thái bộ cài và giới hạn; chỉ chuyển plan sang completed khi bước phát hành đã xác nhận.

## Giới hạn và khôi phục

Không chạy lại full benchmark; số quick bench hiện có đi trước vòng tối ưu cuối. Không tuyên bố toàn bộ test xanh.
Không sửa hoặc xoá stash. Không force-push hoặc di chuyển tag đã công bố. Nếu CI lỗi, giữ nguyên tag để chẩn đoán và sửa theo bằng chứng.
Worktree baseline `/tmp/jagentdesk-v0129-release-check` chỉ dùng đối chiếu, không thay thế repo phát hành.
