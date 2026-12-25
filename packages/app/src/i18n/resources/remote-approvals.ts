// Settings → Host → Agents → "Remote machines" (spec 15.13, ADR-0096), under `remoteApprovals.*`.
// English is the spec's text word for word. `resources.test.ts` keeps every locale's keys in step.

const en = {
  title: "Remote machines",
  bypass: "Run on remote machines without asking",
  bypassHint: "Agents run commands and copy files on your devices and SSH servers without a card",
  confirmTitle: "Stop asking on remote machines?",
  confirmMessage:
    "Any agent on this host can run commands on every connected device and SSH server.",
  confirmAction: "Stop asking",
  cancel: "Cancel",
  allowed: "Allowed machines",
  everyChat: "Every chat",
  untitledChat: "Untitled chat",
  added: "Added {{time}}",
  lastUsed: "Last used {{time}}",
  remove: "Remove",
  empty: "No machines are allowed yet. Choose Always allow on a permission card.",
  noPermission: "This device cannot change remote machine approvals on this host",
  loading: "Loading...",
};

type RemoteApprovalsStrings = typeof en;

const es: RemoteApprovalsStrings = {
  title: "Máquinas remotas",
  bypass: "Ejecutar en máquinas remotas sin preguntar",
  bypassHint:
    "Los agentes ejecutan comandos y copian archivos en tus dispositivos y servidores SSH sin tarjeta",
  confirmTitle: "¿Dejar de preguntar en máquinas remotas?",
  confirmMessage:
    "Cualquier agente de este host puede ejecutar comandos en todos los dispositivos conectados y servidores SSH.",
  confirmAction: "Dejar de preguntar",
  cancel: "Cancelar",
  allowed: "Máquinas permitidas",
  everyChat: "Todos los chats",
  untitledChat: "Chat sin título",
  added: "Añadida {{time}}",
  lastUsed: "Último uso {{time}}",
  remove: "Quitar",
  empty: "Aún no hay máquinas permitidas. Elige Permitir siempre en una tarjeta de permiso.",
  noPermission:
    "Este dispositivo no puede cambiar las aprobaciones de máquinas remotas en este host",
  loading: "Cargando...",
};

const fr: RemoteApprovalsStrings = {
  title: "Machines distantes",
  bypass: "Exécuter sur les machines distantes sans demander",
  bypassHint:
    "Les agents exécutent des commandes et copient des fichiers sur vos appareils et serveurs SSH sans carte",
  confirmTitle: "Ne plus demander sur les machines distantes ?",
  confirmMessage:
    "Tout agent de cet hôte peut exécuter des commandes sur chaque appareil connecté et serveur SSH.",
  confirmAction: "Ne plus demander",
  cancel: "Annuler",
  allowed: "Machines autorisées",
  everyChat: "Toutes les discussions",
  untitledChat: "Discussion sans titre",
  added: "Ajoutée {{time}}",
  lastUsed: "Dernière utilisation {{time}}",
  remove: "Retirer",
  empty:
    "Aucune machine n'est encore autorisée. Choisissez Toujours autoriser sur une carte d'autorisation.",
  noPermission:
    "Cet appareil ne peut pas modifier les autorisations des machines distantes sur cet hôte",
  loading: "Chargement...",
};

const ja: RemoteApprovalsStrings = {
  title: "リモートマシン",
  bypass: "リモートマシンで確認せずに実行",
  bypassHint:
    "エージェントはカードなしでデバイスや SSH サーバーでコマンドを実行し、ファイルをコピーします",
  confirmTitle: "リモートマシンでの確認をやめますか？",
  confirmMessage:
    "このホストのすべてのエージェントが、接続されたすべてのデバイスと SSH サーバーでコマンドを実行できます。",
  confirmAction: "確認をやめる",
  cancel: "キャンセル",
  allowed: "許可されたマシン",
  everyChat: "すべてのチャット",
  untitledChat: "無題のチャット",
  added: "追加 {{time}}",
  lastUsed: "最終使用 {{time}}",
  remove: "削除",
  empty: "許可されたマシンはまだありません。許可カードで「常に許可」を選んでください。",
  noPermission: "このデバイスはこのホストのリモートマシン承認を変更できません",
  loading: "読み込み中...",
};

const ptBR: RemoteApprovalsStrings = {
  title: "Máquinas remotas",
  bypass: "Executar em máquinas remotas sem perguntar",
  bypassHint:
    "Os agentes executam comandos e copiam arquivos nos seus dispositivos e servidores SSH sem cartão",
  confirmTitle: "Parar de perguntar em máquinas remotas?",
  confirmMessage:
    "Qualquer agente deste host pode executar comandos em todos os dispositivos conectados e servidores SSH.",
  confirmAction: "Parar de perguntar",
  cancel: "Cancelar",
  allowed: "Máquinas permitidas",
  everyChat: "Todos os chats",
  untitledChat: "Chat sem título",
  added: "Adicionada {{time}}",
  lastUsed: "Último uso {{time}}",
  remove: "Remover",
  empty: "Nenhuma máquina permitida ainda. Escolha Sempre permitir em um cartão de permissão.",
  noPermission: "Este dispositivo não pode alterar as aprovações de máquinas remotas neste host",
  loading: "Carregando...",
};

const ru: RemoteApprovalsStrings = {
  title: "Удалённые машины",
  bypass: "Выполнять на удалённых машинах без вопросов",
  bypassHint:
    "Агенты выполняют команды и копируют файлы на ваших устройствах и SSH-серверах без карточки",
  confirmTitle: "Больше не спрашивать на удалённых машинах?",
  confirmMessage:
    "Любой агент на этом хосте сможет выполнять команды на каждом подключённом устройстве и SSH-сервере.",
  confirmAction: "Не спрашивать",
  cancel: "Отмена",
  allowed: "Разрешённые машины",
  everyChat: "Все чаты",
  untitledChat: "Чат без названия",
  added: "Добавлено {{time}}",
  lastUsed: "Использовано {{time}}",
  remove: "Удалить",
  empty: "Разрешённых машин пока нет. Выберите «Всегда разрешать» на карточке разрешения.",
  noPermission: "Это устройство не может менять разрешения удалённых машин на этом хосте",
  loading: "Загрузка...",
};

const zhCN: RemoteApprovalsStrings = {
  title: "远程机器",
  bypass: "在远程机器上运行时不再询问",
  bypassHint: "代理会在你的设备和 SSH 服务器上运行命令并复制文件，不显示卡片",
  confirmTitle: "在远程机器上不再询问？",
  confirmMessage: "此主机上的任何代理都可以在每台已连接的设备和 SSH 服务器上运行命令。",
  confirmAction: "不再询问",
  cancel: "取消",
  allowed: "已允许的机器",
  everyChat: "所有聊天",
  untitledChat: "未命名聊天",
  added: "添加于 {{time}}",
  lastUsed: "上次使用 {{time}}",
  remove: "移除",
  empty: "还没有允许的机器。在权限卡片上选择“始终允许”。",
  noPermission: "此设备无法更改此主机上的远程机器审批",
  loading: "加载中...",
};

const vi: RemoteApprovalsStrings = {
  title: "Máy từ xa",
  bypass: "Chạy trên máy từ xa không cần hỏi",
  bypassHint: "Agent chạy lệnh và chép file trên thiết bị và máy chủ SSH của bạn mà không hiện thẻ",
  confirmTitle: "Ngừng hỏi trên máy từ xa?",
  confirmMessage:
    "Mọi agent trên host này đều chạy được lệnh trên mọi thiết bị đã kết nối và máy chủ SSH.",
  confirmAction: "Ngừng hỏi",
  cancel: "Huỷ",
  allowed: "Máy đã cho phép",
  everyChat: "Mọi chat",
  untitledChat: "Chat chưa đặt tên",
  added: "Thêm {{time}}",
  lastUsed: "Dùng lần cuối {{time}}",
  remove: "Gỡ",
  empty: "Chưa có máy nào được cho phép. Chọn Luôn cho phép trên một thẻ xin quyền.",
  noPermission: "Thiết bị này không đổi được quyền duyệt máy từ xa trên host này",
  loading: "Đang tải...",
};

const ar: RemoteApprovalsStrings = {
  title: "الأجهزة البعيدة",
  bypass: "التشغيل على الأجهزة البعيدة دون سؤال",
  bypassHint: "ينفّذ الوكلاء الأوامر وينسخون الملفات على أجهزتك وخوادم SSH دون بطاقة",
  confirmTitle: "التوقف عن السؤال على الأجهزة البعيدة؟",
  confirmMessage: "يمكن لأي وكيل على هذا المضيف تنفيذ أوامر على كل جهاز متصل وخادم SSH.",
  confirmAction: "التوقف عن السؤال",
  cancel: "إلغاء",
  allowed: "الأجهزة المسموح بها",
  everyChat: "كل المحادثات",
  untitledChat: "محادثة بلا عنوان",
  added: "أضيف {{time}}",
  lastUsed: "آخر استخدام {{time}}",
  remove: "إزالة",
  empty: "لا توجد أجهزة مسموح بها بعد. اختر السماح دائمًا على بطاقة إذن.",
  noPermission: "لا يمكن لهذا الجهاز تغيير موافقات الأجهزة البعيدة على هذا المضيف",
  loading: "جارٍ التحميل...",
};

export const remoteApprovalsStrings = { en, es, fr, ja, ptBR, ru, zhCN, vi, ar };
