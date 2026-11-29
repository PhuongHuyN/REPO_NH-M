const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

const nodeDefaults = {
  customer: "Đang chờ thao tác",
  kiosk: "Giao diện sẵn sàng",
  backend: "HTTP :3000",
  database: "FreshVendDB",
  simulator: "Không phải ESP32 thật",
  admin: "SSE mỗi 2 giây",
};

const scenarios = {
  purchase: {
    name: "Luồng mua hàng thành công",
    result: "Đơn DISPENSED · Khách nhận hàng",
    defense: "Điểm IoT nằm ở chỗ thiết bị hỏi hàng chờ, mô phỏng servo rồi báo kết quả nhả về server. Thanh toán và nhả hàng là hai sự kiện tách biệt.",
    steps: [
      {
        from: "customer", to: "kiosk", method: "EVENT",
        title: "Khách chọn sản phẩm",
        description: "Khách thao tác trên màn hình cảm ứng. Frontend giữ giỏ tạm thời trước khi gửi yêu cầu tạo đơn.",
        endpoint: "Kiosk UI · addToCart()", processor: "app/web/js/kiosk.js",
        payload: { columnId: 1, product: "Dưa hấu cắt miếng", qty: 1 },
        fromStatus: "Đã chọn 1 sản phẩm", toStatus: "Giỏ hàng: 1 mục",
      },
      {
        from: "kiosk", to: "backend", method: "POST",
        title: "Kiosk yêu cầu tạo đơn",
        description: "Bearer JWT chứng minh tài khoản Kiosk. Backend kiểm máy được giao và kiểm từng dòng trong giỏ.",
        endpoint: "POST /api/orders", processor: "routes/sales.js · validation + TVP",
        payload: { machineId: 1, items: [{ columnId: 1, qty: 1 }] },
        fromStatus: "Đang gửi JSON", toStatus: "JWT ✓ · Input ✓",
      },
      {
        from: "backend", to: "database", method: "SQL",
        title: "Giữ hàng và tạo đơn",
        description: "Stored procedure khóa dòng tồn phù hợp, cấp lô theo FIFO và tạo Order cùng OrderItem trong một transaction.",
        endpoint: "EXEC sales.sp_CreateOrder", processor: "UPDLOCK · FIFO · BEGIN TRAN",
        payload: { MachineId: 1, Items: "sales.OrderItemType", transaction: "atomic" },
        fromStatus: "Gọi procedure", toStatus: "Order #1633 · PENDING",
      },
      {
        from: "backend", to: "kiosk", method: "EVENT",
        title: "Trả đơn PENDING và mã QR",
        description: "Kiosk nhận mã đơn, số tiền và tạo VietQR. Hiển thị QR chưa có nghĩa là hệ thống đã nhận tiền.",
        endpoint: "Response 201 + POST /api/payments/qr", processor: "groupOrder() · vietqr.build()",
        payload: { orderId: 1633, status: "PENDING", amount: 25000, content: "FV1633" },
        fromStatus: "Response 201", toStatus: "Đang hiển thị VietQR",
      },
      {
        from: "customer", to: "kiosk", method: "EVENT",
        title: "Giả lập khách đã chuyển khoản",
        description: "Trong DB_MODE=demo, nút này thay webhook ngân hàng. Đây là thao tác mô phỏng, không phải giao dịch thật.",
        endpoint: "Nút “Giả lập: đã chuyển khoản”", processor: "Chỉ khả dụng trong demo mode",
        payload: { action: "simulate_payment", warning: "Không chuyển tiền thật" },
        fromStatus: "Xác nhận demo", toStatus: "Gửi xác nhận thanh toán",
      },
      {
        from: "kiosk", to: "backend", method: "POST",
        title: "Backend nhận xác nhận thanh toán",
        description: "Bản thật dùng webhook có API key hoặc chữ ký HMAC. Bản demo tạo mã giao dịch giả để chạy đủ luồng.",
        endpoint: "POST /api/demo/orders/1633/pay", processor: "routes/sales.js · confirmPayment()",
        payload: { gatewayTxnId: "DEMO-1633-A1B2C3", method: "VIETQR", amount: 25000 },
        fromStatus: "Chờ máy xử lý", toStatus: "Xác minh giao dịch",
      },
      {
        from: "backend", to: "database", method: "SQL",
        title: "Đơn chuyển sang PAID",
        description: "Procedure kiểm số tiền, trạng thái đơn và idempotency key rồi ghi Payment, cập nhật Order trong transaction.",
        endpoint: "EXEC sales.sp_ConfirmPayment", processor: "Payment + Order · idempotent",
        payload: { OrderId: 1633, Status: "PAID", PaymentMethod: "VIETQR" },
        fromStatus: "Payment hợp lệ", toStatus: "Order #1633 · PAID",
      },
      {
        from: "simulator", to: "backend", method: "GET",
        title: "Thiết bị hỏi hàng chờ nhả",
        description: "Simulator đóng vai bộ điều khiển máy và hỏi queue mỗi 1,5 giây bằng X-Device-Key.",
        endpoint: "GET /api/dispense-queue?machineId=1", processor: "auth: user-or-device · vw_DispenseQueue",
        payload: { header: "X-Device-Key: ••••••", pollEveryMs: 1500 },
        fromStatus: "Poll queue", toStatus: "Device key ✓",
      },
      {
        from: "backend", to: "simulator", method: "EVENT",
        title: "Server giao lệnh nhả",
        description: "Queue chỉ trả các dòng hàng đã thanh toán và chưa nhả. Simulator nhận cột cần điều khiển.",
        endpoint: "Response 200", processor: "sales.vw_DispenseQueue",
        payload: [{ orderItemId: 2048, orderId: 1633, columnNo: 1, qty: 1 }],
        fromStatus: "Queue: 1 item", toStatus: "Servo mô phỏng đang quay",
      },
      {
        from: "simulator", to: "backend", method: "POST",
        title: "Thiết bị báo nhả thành công",
        description: "Không phải server tự giả định khách đã nhận hàng. Thiết bị phải báo SUCCESS sau khi cơ cấu nhả hoàn tất.",
        endpoint: "POST /api/orders/items/2048/dispense", processor: "routes/sales.js · Device auth",
        payload: { result: "SUCCESS", errorCode: null },
        fromStatus: "Servo: SUCCESS", toStatus: "Đang ghi kết quả",
      },
      {
        from: "backend", to: "database", method: "SQL",
        title: "Ghi sự kiện nhả và hoàn tất đơn",
        description: "SQL thêm DispenseEvents và chuyển trạng thái đơn sang DISPENSED khi các dòng đều đã nhả.",
        endpoint: "EXEC sales.sp_RecordDispense", processor: "DispenseEvents + Order",
        payload: { attemptNo: 1, result: "SUCCESS", orderStatus: "DISPENSED" },
        fromStatus: "Xử lý nghiệp vụ", toStatus: "Order #1633 · DISPENSED",
      },
      {
        from: "backend", to: "admin", method: "SSE",
        title: "Dashboard nhận trạng thái mới",
        description: "Server gửi health và cảnh báo đến Admin bằng Server-Sent Events. Kiosk đồng thời hiển thị mời khách nhận hàng.",
        endpoint: "GET /api/stream", processor: "SSE health event · khoảng 2 giây",
        payload: { event: "health", order: 1633, machineStatus: "ACTIVE", openAlerts: 0 },
        fromStatus: "Push SSE", toStatus: "Đội máy đã cập nhật",
      },
    ],
  },

  jam: {
    name: "Luồng kẹt hàng và hoàn tiền",
    result: "3 lần JAM · Đơn REFUNDED · Cảnh báo HIGH",
    defense: "Simulator tạo mã E_MOTOR_STALL để kiểm thử nghiệp vụ. Điều này chứng minh phần mềm xử lý JAM, không chứng minh servo vật lý thật đã kẹt hoặc đã được nghiệm thu.",
    steps: [
      {
        from: "backend", to: "simulator", method: "EVENT", title: "Đơn PAID xuất hiện trong queue",
        description: "Giả sử khách đã trả tiền. Thiết bị nhận dòng hàng cần nhả từ queue của máy 1.",
        endpoint: "sales.vw_DispenseQueue", processor: "Order PAID → item chờ nhả",
        payload: { orderId: 1701, orderItemId: 2201, columnNo: 2 },
        fromStatus: "Order #1701 · PAID", toStatus: "Chuẩn bị servo",
      },
      {
        from: "simulator", to: "backend", method: "POST", title: "Lần nhả thứ nhất bị kẹt",
        description: "Simulator chạy với cờ --jam 1 và gửi JAM cùng mã lỗi motor.",
        endpoint: "POST /api/orders/items/2201/dispense", processor: "Device auth · validation",
        payload: { result: "JAM", errorCode: "E_MOTOR_STALL" },
        fromStatus: "JAM lần 1", toStatus: "Ghi nhận lần thử", tone: "warning",
      },
      {
        from: "backend", to: "database", method: "SQL", title: "SQL ghi AttemptNo = 1",
        description: "DispenseEvents lưu từng lần thử. Đơn chưa hoàn tiền vì vẫn còn quyền retry.",
        endpoint: "EXEC sales.sp_RecordDispense", processor: "UQ(OrderItemId, AttemptNo)",
        payload: { attemptNo: 1, result: "JAM", orderStatus: "PAID" },
        fromStatus: "Retry được phép", toStatus: "1/3 lần JAM", tone: "warning",
      },
      {
        from: "simulator", to: "backend", method: "POST", title: "Lần nhả thứ hai vẫn kẹt",
        description: "Thiết bị tiếp tục báo kết quả thực tế thay vì backend tự tăng bộ đếm.",
        endpoint: "POST /api/orders/items/2201/dispense", processor: "sales route",
        payload: { result: "JAM", errorCode: "E_MOTOR_STALL" },
        fromStatus: "JAM lần 2", toStatus: "Ghi nhận lần thử", tone: "warning",
      },
      {
        from: "backend", to: "database", method: "SQL", title: "SQL ghi AttemptNo = 2",
        description: "Unique constraint bảo đảm một số lần thử không bị ghi trùng.",
        endpoint: "EXEC sales.sp_RecordDispense", processor: "DispenseEvents",
        payload: { attemptNo: 2, result: "JAM", orderStatus: "PAID" },
        fromStatus: "Còn 1 lần retry", toStatus: "2/3 lần JAM", tone: "warning",
      },
      {
        from: "simulator", to: "backend", method: "POST", title: "Lần nhả thứ ba bị kẹt",
        description: "Đã chạm ngưỡng tối đa. Backend chuyển quyết định nghiệp vụ cho procedure SQL.",
        endpoint: "POST /api/orders/items/2201/dispense", processor: "Device auth",
        payload: { result: "JAM", errorCode: "E_MOTOR_STALL" },
        fromStatus: "JAM lần 3", toStatus: "Ngưỡng lỗi đạt", tone: "error",
      },
      {
        from: "backend", to: "database", method: "SQL", title: "Tự động tạo hoàn tiền",
        description: "Procedure ghi lần JAM thứ ba, tạo Refund và chuyển Order sang REFUNDED trong giao dịch.",
        endpoint: "EXEC sales.sp_RecordDispense", processor: "DispenseEvents + Refund + Order",
        payload: { attemptNo: 3, refundAmount: 35000, orderStatus: "REFUNDED" },
        fromStatus: "Kích hoạt refund", toStatus: "Order #1701 · REFUNDED", tone: "error",
      },
      {
        from: "database", to: "admin", method: "SSE", title: "Admin nhận cảnh báo kẹt hàng",
        description: "Cảnh báo mức HIGH cho biết máy, cột, đơn và việc hoàn tiền. Nhân viên cần kiểm tra cơ khí.",
        endpoint: "iot.vw_OpenAlerts → /api/stream", processor: "DISPENSE_JAM · HIGH",
        payload: { type: "DISPENSE_JAM", severity: "HIGH", machineId: 1, orderId: 1701 },
        fromStatus: "Alert đã tạo", toStatus: "Cảnh báo HIGH", tone: "error",
      },
      {
        from: "backend", to: "kiosk", method: "EVENT", title: "Kiosk thông báo hoàn tiền",
        description: "Khách được hướng dẫn không chờ sản phẩm và liên hệ hỗ trợ nếu cần.",
        endpoint: "GET /api/orders/1701", processor: "Order status polling",
        payload: { status: "REFUNDED", message: "Giao dịch đã được hoàn do máy kẹt hàng" },
        fromStatus: "Trả trạng thái đơn", toStatus: "Hiển thị REFUNDED", tone: "error",
      },
    ],
  },

  overheat: {
    name: "Luồng giám sát quá nhiệt",
    result: "Máy DEGRADED · Tạm dừng phục vụ",
    defense: "Rule cảnh báo nhiệt chạy đầy đủ trong fakeDb của chế độ demo. Bản SQL thật hiện cần đối chiếu thêm để chứng minh có hành vi tương đương; không dùng demo để kết luận an toàn thực phẩm.",
    steps: [
      {
        from: "simulator", to: "backend", method: "POST", title: "Simulator đọc nhiệt độ 10,2°C",
        description: "Giá trị được sinh bởi hàm mô phỏng DHT22, không phải số đo từ cảm biến vật lý.",
        endpoint: "POST /api/iot/telemetry", processor: "X-Device-Key · JSON validation",
        payload: { machineId: 3, readings: [{ temp: 10.2, hum: 81, door: 0 }] },
        fromStatus: "DHT22 giả: 10,2°C", toStatus: "Device key ✓", tone: "warning",
      },
      {
        from: "backend", to: "database", method: "SQL", title: "Lưu telemetry và heartbeat",
        description: "API chuyển nguyên gói JSON cho procedure ingest. Dữ liệu được gắn MachineId và thời điểm.",
        endpoint: "EXEC iot.sp_IngestTelemetry", processor: "OPENJSON → iot.Telemetry",
        payload: { machineId: 3, temperature: 10.2, threshold: "2–8°C" },
        fromStatus: "Payload hợp lệ", toStatus: "Telemetry đã lưu", tone: "warning",
      },
      {
        from: "simulator", to: "backend", method: "POST", title: "Ba mẫu liên tiếp vượt ngưỡng",
        description: "Kịch bản demo gửi nhiều mẫu nóng để đạt ConsecutiveBreaches = 3.",
        endpoint: "POST /api/iot/telemetry", processor: "Demo threshold evaluator",
        payload: { lastThree: [9.4, 9.8, 10.2], maxTemp: 8, consecutiveBreaches: 3 },
        fromStatus: "3 mẫu nóng", toStatus: "Đánh giá ngưỡng", tone: "warning",
      },
      {
        from: "backend", to: "database", method: "SQL", title: "Tạo cảnh báo và đổi trạng thái máy",
        description: "Trong mô phỏng, hệ thống tạo TEMP_HIGH và chuyển máy từ ACTIVE sang DEGRADED.",
        endpoint: "Demo rule: telemetry → alert", processor: "iot.Alerts + iot.Machines",
        payload: { alertType: "TEMP_HIGH", severity: "HIGH", oldStatus: "ACTIVE", newStatus: "DEGRADED" },
        fromStatus: "Rule vi phạm", toStatus: "Machine 3 · DEGRADED", tone: "error",
      },
      {
        from: "database", to: "admin", method: "SSE", title: "Admin thấy cảnh báo tức thời",
        description: "SSE gửi nhiệt độ mới, trạng thái máy và danh sách cảnh báo chưa xử lý.",
        endpoint: "GET /api/stream", processor: "health event mỗi khoảng 2 giây",
        payload: { machineId: 3, lastTemp: 10.2, status: "DEGRADED", openAlerts: 1 },
        fromStatus: "Push health", toStatus: "TEMP_HIGH · 10,2°C", tone: "error",
      },
      {
        from: "backend", to: "kiosk", method: "EVENT", title: "Kiosk tạm ngưng bán",
        description: "Kiosk đọc MachineHealth và không cho tạo đơn khi máy không còn IsServing.",
        endpoint: "GET /api/kiosk/menu", processor: "iot.vw_MachineHealth",
        payload: { status: "DEGRADED", isServing: false, message: "Tạm ngưng bán để kiểm tra nhiệt độ" },
        fromStatus: "Health response", toStatus: "MÁY TẠM NGƯNG", tone: "warning",
      },
      {
        from: "admin", to: "database", method: "EVENT", title: "Operator kiểm tra trước khi xóa lỗi",
        description: "Không được bấm ACTIVE để che cảnh báo. Nhân viên phải xử lý nguyên nhân, ghi chú rồi mới xóa trạng thái lỗi.",
        endpoint: "PUT /api/iot/machines/3/clear-fault", processor: "iot.sp_ClearFault · audit",
        payload: { note: "Đã kiểm tra hệ thống làm lạnh", requirement: "Xác minh vật lý trước" },
        fromStatus: "Đang xử lý cảnh báo", toStatus: "Chờ xác minh kỹ thuật", tone: "warning",
      },
    ],
  },

  offline: {
    name: "Luồng phát hiện máy mất kết nối",
    result: "Máy OFFLINE · Admin được cảnh báo",
    defense: "Cờ --offline chỉ làm simulator im lặng. Job heartbeat mới là thành phần kết luận OFFLINE; cần bật SQL Agent hoặc JOBS_FALLBACK để kịch bản thật tự chạy.",
    steps: [
      {
        from: "simulator", to: "backend", method: "EVENT", title: "Máy ngừng gửi telemetry",
        description: "Cờ --offline 4 làm simulator máy 4 im lặng. Không có payload đặc biệt mang nội dung “tôi offline”.",
        endpoint: "Không có request mới", processor: "Simulator bỏ telemetry và poll queue",
        payload: { machineId: 4, lastHeartbeat: "10:20:00", currentTime: "10:26:00" },
        fromStatus: "Mất mạng mô phỏng", toStatus: "Không nhận heartbeat", tone: "warning",
      },
      {
        from: "backend", to: "database", method: "SQL", title: "Job kiểm tra heartbeat quá hạn",
        description: "Timer dự phòng hoặc SQL Agent gọi procedure. Máy quá thời gian cho phép mới bị kết luận OFFLINE.",
        endpoint: "EXEC iot.sp_CheckHeartbeat @Minutes=5", processor: "jobs.js hoặc SQL Agent",
        payload: { timeoutMinutes: 5, machineId: 4, elapsedMinutes: 6 },
        fromStatus: "Job phút đang chạy", toStatus: "Heartbeat đã quá hạn", tone: "warning",
      },
      {
        from: "database", to: "admin", method: "SSE", title: "Máy chuyển sang OFFLINE",
        description: "Database cập nhật trạng thái và tạo cảnh báo mất kết nối; dashboard nhận trong lượt SSE tiếp theo.",
        endpoint: "iot.Machines + iot.Alerts → /api/stream", processor: "OFFLINE · HIGH",
        payload: { machineId: 4, status: "OFFLINE", alertType: "OFFLINE", severity: "HIGH" },
        fromStatus: "Machine 4 · OFFLINE", toStatus: "Cảnh báo mất kết nối", tone: "error",
      },
      {
        from: "backend", to: "kiosk", method: "EVENT", title: "Kiosk ngừng phục vụ",
        description: "Máy offline không được nhận đơn mới vì không thể bảo đảm thanh toán xong sẽ nhả được hàng.",
        endpoint: "GET /api/kiosk/menu", processor: "MachineHealth.IsServing = false",
        payload: { status: "OFFLINE", isServing: false, message: "Máy tạm ngưng phục vụ" },
        fromStatus: "Health response", toStatus: "MẤT KẾT NỐI", tone: "error",
      },
      {
        from: "simulator", to: "backend", method: "POST", title: "Thiết bị kết nối lại",
        description: "Simulator gửi lại telemetry. Bộ đệm RAM có thể gửi bù tối đa 500 mẫu nhưng mất nếu tiến trình bị tắt.",
        endpoint: "POST /api/iot/telemetry", processor: "Retry + buffer trong esp32.js",
        payload: { machineId: 4, readings: [{ temp: 4.6, hum: 78, door: 0 }], buffered: 12 },
        fromStatus: "Mạng đã trở lại", toStatus: "Nhận telemetry mới",
      },
      {
        from: "backend", to: "database", method: "SQL", title: "Cập nhật heartbeat mới",
        description: "Có tín hiệu trở lại chưa tự chứng minh máy an toàn. Quy trình phục hồi trạng thái cần được kiểm thử riêng.",
        endpoint: "EXEC iot.sp_IngestTelemetry", processor: "Telemetry + LastHeartbeat",
        payload: { lastHeartbeat: "10:27:00", note: "Cần xác minh quy tắc phục hồi ACTIVE" },
        fromStatus: "Ingest thành công", toStatus: "Heartbeat đã cập nhật", tone: "warning",
      },
    ],
  },
};

const state = {
  scenario: "purchase",
  index: 0,
  running: false,
  runToken: 0,
  animation: null,
};

const refs = {
  map: $("#system-map"),
  svg: $("#connections"),
  packet: $("#packet"),
  play: $("#play"),
  step: $("#step"),
  reset: $("#reset"),
  speed: $("#speed"),
  progress: $("#progress"),
  counter: $("#step-counter"),
  result: $("#scenario-result"),
  flowName: $("#flow-name"),
  method: $("#method-badge"),
  title: $("#step-title"),
  description: $("#step-description"),
  endpoint: $("#endpoint"),
  processor: $("#processor"),
  payload: $("#payload"),
  defense: $("#defense-text"),
  log: $("#event-log"),
};

const edgeKey = (a, b) => [a, b].sort().join("--");
const connections = [
  ["customer", "kiosk"],
  ["kiosk", "backend"],
  ["backend", "database"],
  ["backend", "simulator"],
  ["backend", "admin"],
  ["database", "admin"],
];

function nodeCenter(name) {
  const node = document.querySelector(`[data-node="${name}"]`);
  const mapRect = refs.map.getBoundingClientRect();
  const rect = node.getBoundingClientRect();
  return {
    x: rect.left - mapRect.left + rect.width / 2,
    y: rect.top - mapRect.top + rect.height / 2,
  };
}

function drawConnections() {
  refs.svg.querySelectorAll(".connection").forEach((line) => line.remove());
  if (window.innerWidth <= 780) return;
  for (const [from, to] of connections) {
    const a = nodeCenter(from);
    const b = nodeCenter(to);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const curve = Math.abs(dx) > Math.abs(dy) ? dy * .18 : dx * .18;
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", `M ${a.x} ${a.y} Q ${(a.x + b.x) / 2 - curve} ${(a.y + b.y) / 2 + curve} ${b.x} ${b.y}`);
    path.setAttribute("class", "connection");
    path.dataset.edge = edgeKey(from, to);
    refs.svg.appendChild(path);
  }
}

function clearVisualState() {
  $$(".system-node").forEach((node) => node.classList.remove("active", "error", "warning"));
  refs.svg.querySelectorAll(".connection").forEach((line) => line.classList.remove("active"));
}

function updateNode(name, text, tone) {
  const node = document.querySelector(`[data-node="${name}"]`);
  node.classList.add("active");
  if (tone === "error") node.classList.add("error");
  if (tone === "warning") node.classList.add("warning");
  if (text) node.querySelector("output").textContent = text;
}

function resetNodeOutputs() {
  for (const [name, text] of Object.entries(nodeDefaults)) {
    document.querySelector(`[data-node="${name}"] output`).textContent = text;
  }
}

function setInspector(step) {
  refs.method.textContent = step.method;
  refs.method.className = `method ${step.method.toLowerCase()}`;
  refs.title.textContent = step.title;
  refs.description.textContent = step.description;
  refs.endpoint.textContent = step.endpoint;
  refs.processor.textContent = step.processor;
  refs.payload.textContent = JSON.stringify(step.payload, null, 2);
}

function addLog(step, index) {
  refs.log.querySelector(".empty-log")?.remove();
  const row = document.createElement("div");
  row.className = "log-row";
  const statusClass = step.tone === "error" ? "fail" : step.tone === "warning" ? "warn" : "";
  const statusText = step.tone === "error" ? "ALERT" : step.tone === "warning" ? "WARN" : "OK";
  const time = new Date(Date.now() + index * 1000).toLocaleTimeString("vi-VN", { hour12: false });
  row.innerHTML = `
    <span class="log-time">${time}</span>
    <span class="log-route">${step.from} → ${step.to}</span>
    <span class="log-message">${step.title}</span>
    <span class="log-status ${statusClass}">${statusText}</span>
  `;
  refs.log.prepend(row);
}

function animatePacket(from, to, duration) {
  if (window.innerWidth <= 780) return Promise.resolve();
  const start = nodeCenter(from);
  const end = nodeCenter(to);
  refs.packet.style.display = "grid";
  refs.packet.style.left = "0";
  refs.packet.style.top = "0";
  state.animation?.cancel();
  state.animation = refs.packet.animate([
    { transform: `translate(${start.x - 17}px, ${start.y - 17}px) scale(.65)`, opacity: 0 },
    { transform: `translate(${start.x - 17}px, ${start.y - 17}px) scale(1)`, opacity: 1, offset: .12 },
    { transform: `translate(${end.x - 17}px, ${end.y - 17}px) scale(1)`, opacity: 1, offset: .88 },
    { transform: `translate(${end.x - 17}px, ${end.y - 17}px) scale(.65)`, opacity: 0 },
  ], { duration, easing: "cubic-bezier(.45,.05,.18,1)", fill: "forwards" });
  return state.animation.finished.catch(() => {}).finally(() => { refs.packet.style.display = "none"; });
}

function updateProgress() {
  const scenario = scenarios[state.scenario];
  refs.counter.textContent = `Bước ${state.index} / ${scenario.steps.length}`;
  refs.progress.style.width = `${state.index / scenario.steps.length * 100}%`;
  if (state.index === 0) refs.result.textContent = "Sẵn sàng";
  else if (state.index === scenario.steps.length) refs.result.textContent = scenario.result;
  else refs.result.textContent = "Đang mô phỏng";
}

async function executeNext(automatic = false) {
  const scenario = scenarios[state.scenario];
  if (state.index >= scenario.steps.length) return false;
  const step = scenario.steps[state.index];
  const currentIndex = state.index;
  clearVisualState();
  updateNode(step.from, step.fromStatus, step.tone);
  updateNode(step.to, step.toStatus, step.tone);
  const line = refs.svg.querySelector(`[data-edge="${edgeKey(step.from, step.to)}"]`);
  line?.classList.add("active");
  setInspector(step);
  addLog(step, currentIndex);
  refs.defense.textContent = scenario.defense;

  const speed = Number(refs.speed.value);
  await animatePacket(step.from, step.to, Math.max(300, speed * .72));
  state.index += 1;
  updateProgress();

  if (!automatic && state.index === scenario.steps.length) finishRun();
  return true;
}

function finishRun() {
  state.running = false;
  refs.play.classList.remove("running");
  refs.play.innerHTML = '<span class="play-icon">▶</span> Chạy lại';
}

async function playScenario() {
  if (state.running) {
    state.running = false;
    state.runToken += 1;
    refs.play.classList.remove("running");
    refs.play.innerHTML = '<span class="play-icon">▶</span> Tiếp tục';
    return;
  }
  if (state.index >= scenarios[state.scenario].steps.length) resetScenario(false);
  state.running = true;
  const token = ++state.runToken;
  refs.play.classList.add("running");
  refs.play.textContent = "Tạm dừng";
  while (state.running && token === state.runToken) {
    const moved = await executeNext(true);
    if (!moved || state.index >= scenarios[state.scenario].steps.length) break;
    await new Promise((resolve) => setTimeout(resolve, Math.max(120, Number(refs.speed.value) * .28)));
  }
  if (token === state.runToken && state.index >= scenarios[state.scenario].steps.length) finishRun();
}

function resetScenario(clearLog = true) {
  state.running = false;
  state.runToken += 1;
  state.index = 0;
  state.animation?.cancel();
  refs.packet.style.display = "none";
  clearVisualState();
  resetNodeOutputs();
  const scenario = scenarios[state.scenario];
  refs.flowName.textContent = scenario.name;
  refs.defense.textContent = scenario.defense;
  refs.method.textContent = "IDLE";
  refs.method.className = "method idle";
  refs.title.textContent = "Nhấn “Chạy mô phỏng”";
  refs.description.textContent = "Mỗi bước sẽ cho biết thành phần nào gọi thành phần nào, API hoặc SQL được sử dụng và dữ liệu thay đổi ra sao.";
  refs.endpoint.textContent = "—";
  refs.processor.textContent = "—";
  refs.payload.textContent = JSON.stringify({ status: "ready", scenario: scenario.name, note: "Dữ liệu minh họa" }, null, 2);
  refs.play.classList.remove("running");
  refs.play.innerHTML = '<span class="play-icon">▶</span> Chạy mô phỏng';
  if (clearLog) refs.log.innerHTML = '<div class="empty-log">Chưa có sự kiện. Hãy chạy một kịch bản ở phía trên.</div>';
  updateProgress();
}

$$(".scenario").forEach((button) => {
  button.addEventListener("click", () => {
    $$(".scenario").forEach((item) => item.classList.remove("active"));
    button.classList.add("active");
    state.scenario = button.dataset.scenario;
    resetScenario();
  });
});

refs.play.addEventListener("click", playScenario);
refs.step.addEventListener("click", async () => {
  if (state.running) await playScenario();
  await executeNext(false);
});
refs.reset.addEventListener("click", () => resetScenario());
$("#clear-log").addEventListener("click", () => {
  refs.log.innerHTML = '<div class="empty-log">Nhật ký đã được xóa.</div>';
});
$("#copy-payload").addEventListener("click", async (event) => {
  try {
    await navigator.clipboard.writeText(refs.payload.textContent);
    const old = event.currentTarget.textContent;
    event.currentTarget.textContent = "Đã chép";
    setTimeout(() => { event.currentTarget.textContent = old; }, 1000);
  } catch {
    event.currentTarget.textContent = "Không thể chép";
  }
});

let resizeTimer;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(drawConnections, 100);
});

window.addEventListener("load", () => {
  drawConnections();
  resetScenario();
});
