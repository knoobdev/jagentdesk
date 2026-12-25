// Settings → Host → Connected hosts (spec 15.22, ADR-0095), under `connectedHosts.*`. English is
// the spec's text word for word. `resources.test.ts` keeps every locale's keys in step with it.

const en = {
  title: "Connected hosts",
  noPermission: "This device cannot manage hosts on this daemon",
  offline: "Connect to this host to manage its connected hosts.",
  updateHost: "Update this host to manage connected hosts here.",
  loading: "Loading...",
  lastOnline: "Last online {{time}}",
  status: {
    connected: "Connected",
    connecting: "Connecting",
    offline: "Offline",
    outdated: "Outdated",
    disabled: "Disabled",
    error: "Error",
  },
  empty: {
    title: "No connected hosts yet",
    body: "Add a host to let agents on this daemon work with agents on another workstation.",
  },
  actions: {
    addHost: "Add host",
    addHostHint: "Paste a pairing link from the other host's Pair a device screen",
    enabled: "Enabled",
    enabledHint: "Disabled hosts are hidden from agents and paired devices",
    rename: "Rename",
    save: "Save",
    cancel: "Cancel",
    remove: "Remove",
  },
  removeDialog: {
    title: "Remove {{label}}?",
    message:
      "Agents and workspaces on {{label}} keep running. This host's saved key is deleted from this daemon.",
  },
  add: {
    pairingLink: "Pairing link",
    label: "Label",
    labelHint: "Shown in Settings and in agent results",
    continue: "Continue",
  },
  compare: {
    hint: "Compare this code with the one shown on {{label}}",
    hintNoLabel: "Compare this code with the one shown on the other host",
    codesMatch: "Codes match",
  },
  errors: {
    pairingExpired: "Pairing expired",
    resourceLimit: "Remove a host before adding another.",
    invalidConnection: "Invalid pairing link",
  },
  link: {
    groupTitle: "Hosts in this app",
    button: "Link",
    offline: "Host is offline",
    linking: "Linking...",
    dialogTitle: "Link {{hostB}} to {{hostA}}?",
    dialogMessage:
      "Agents on {{hostA}} and devices paired with {{hostA}} will be able to control {{hostB}}.",
    errors: {
      mismatch: "The verification codes did not match. Nothing was linked.",
      unreachable: "{{hostA}} cannot reach {{hostB}}.",
      forbidden: "This device cannot pair devices on {{hostB}}",
    },
  },
  // Agents and projects across hosts (spec 04 §15, 39.3.1, 39.4).
  views: {
    thisHost: "This host",
    showingHosts: "Showing {{shown}} of {{total}} hosts",
    showAll: "Show all",
    fromHost: "From {{host}}",
    fromAnotherHost: "From another host",
  },
};

type ConnectedHostsStrings = typeof en;

const es: ConnectedHostsStrings = {
  title: "Hosts conectados",
  noPermission: "Este dispositivo no puede gestionar hosts en este daemon",
  offline: "Conéctate a este host para gestionar sus hosts conectados.",
  updateHost: "Actualiza este host para gestionar aquí los hosts conectados.",
  loading: "Cargando...",
  lastOnline: "En línea por última vez {{time}}",
  status: {
    connected: "Conectado",
    connecting: "Conectando",
    offline: "Sin conexión",
    outdated: "Desactualizado",
    disabled: "Desactivado",
    error: "Error",
  },
  empty: {
    title: "Aún no hay hosts conectados",
    body: "Añade un host para que los agentes de este daemon trabajen con los agentes de otra estación de trabajo.",
  },
  actions: {
    addHost: "Añadir host",
    addHostHint:
      "Pega un enlace de emparejamiento de la pantalla Emparejar un dispositivo del otro host",
    enabled: "Activado",
    enabledHint:
      "Los hosts desactivados quedan ocultos para los agentes y los dispositivos emparejados",
    rename: "Renombrar",
    save: "Guardar",
    cancel: "Cancelar",
    remove: "Quitar",
  },
  removeDialog: {
    title: "¿Quitar {{label}}?",
    message:
      "Los agentes y espacios de trabajo de {{label}} siguen en marcha. La clave guardada de este host se borra de este daemon.",
  },
  add: {
    pairingLink: "Enlace de emparejamiento",
    label: "Etiqueta",
    labelHint: "Se muestra en Ajustes y en los resultados de los agentes",
    continue: "Continuar",
  },
  compare: {
    hint: "Compara este código con el que aparece en {{label}}",
    hintNoLabel: "Compara este código con el que aparece en el otro host",
    codesMatch: "Los códigos coinciden",
  },
  errors: {
    pairingExpired: "El emparejamiento caducó",
    resourceLimit: "Quita un host antes de añadir otro.",
    invalidConnection: "Enlace de emparejamiento no válido",
  },
  link: {
    groupTitle: "Hosts en esta app",
    button: "Vincular",
    offline: "El host no está conectado",
    linking: "Vinculando...",
    dialogTitle: "¿Vincular {{hostB}} con {{hostA}}?",
    dialogMessage:
      "Los agentes de {{hostA}} y los dispositivos emparejados con {{hostA}} podrán controlar {{hostB}}.",
    errors: {
      mismatch: "Los códigos de verificación no coincidían. No se vinculó nada.",
      unreachable: "{{hostA}} no puede llegar a {{hostB}}.",
      forbidden: "Este dispositivo no puede emparejar dispositivos en {{hostB}}",
    },
  },
  views: {
    thisHost: "Este host",
    showingHosts: "Mostrando {{shown}} de {{total}} hosts",
    showAll: "Mostrar todos",
    fromHost: "Desde {{host}}",
    fromAnotherHost: "Desde otro host",
  },
};

const fr: ConnectedHostsStrings = {
  title: "Hôtes connectés",
  noPermission: "Cet appareil ne peut pas gérer les hôtes de ce daemon",
  offline: "Connectez-vous à cet hôte pour gérer ses hôtes connectés.",
  updateHost: "Mettez à jour cet hôte pour gérer ici les hôtes connectés.",
  loading: "Chargement...",
  lastOnline: "Dernière connexion {{time}}",
  status: {
    connected: "Connecté",
    connecting: "Connexion",
    offline: "Hors ligne",
    outdated: "Obsolète",
    disabled: "Désactivé",
    error: "Erreur",
  },
  empty: {
    title: "Aucun hôte connecté pour l'instant",
    body: "Ajoutez un hôte pour que les agents de ce daemon travaillent avec ceux d'un autre poste de travail.",
  },
  actions: {
    addHost: "Ajouter un hôte",
    addHostHint: "Collez un lien d'appairage depuis l'écran Appairer un appareil de l'autre hôte",
    enabled: "Activé",
    enabledHint: "Les hôtes désactivés sont masqués pour les agents et les appareils appairés",
    rename: "Renommer",
    save: "Enregistrer",
    cancel: "Annuler",
    remove: "Retirer",
  },
  removeDialog: {
    title: "Retirer {{label}} ?",
    message:
      "Les agents et espaces de travail de {{label}} continuent de tourner. La clé enregistrée de cet hôte est supprimée de ce daemon.",
  },
  add: {
    pairingLink: "Lien d'appairage",
    label: "Libellé",
    labelHint: "Affiché dans les Réglages et dans les résultats des agents",
    continue: "Continuer",
  },
  compare: {
    hint: "Comparez ce code avec celui affiché sur {{label}}",
    hintNoLabel: "Comparez ce code avec celui affiché sur l'autre hôte",
    codesMatch: "Les codes correspondent",
  },
  errors: {
    pairingExpired: "L'appairage a expiré",
    resourceLimit: "Retirez un hôte avant d'en ajouter un autre.",
    invalidConnection: "Lien d'appairage non valide",
  },
  link: {
    groupTitle: "Hôtes dans cette app",
    button: "Lier",
    offline: "L'hôte est hors ligne",
    linking: "Liaison...",
    dialogTitle: "Lier {{hostB}} à {{hostA}} ?",
    dialogMessage:
      "Les agents de {{hostA}} et les appareils appairés avec {{hostA}} pourront contrôler {{hostB}}.",
    errors: {
      mismatch: "Les codes de vérification ne correspondaient pas. Rien n'a été lié.",
      unreachable: "{{hostA}} ne peut pas joindre {{hostB}}.",
      forbidden: "Cet appareil ne peut pas appairer d'appareils sur {{hostB}}",
    },
  },
  views: {
    thisHost: "Cet hôte",
    showingHosts: "{{shown}} hôtes affichés sur {{total}}",
    showAll: "Tout afficher",
    fromHost: "Depuis {{host}}",
    fromAnotherHost: "Depuis un autre hôte",
  },
};

const ja: ConnectedHostsStrings = {
  title: "接続済みホスト",
  noPermission: "このデバイスはこのデーモンのホストを管理できません",
  offline: "接続済みホストを管理するには、このホストに接続してください。",
  updateHost: "ここで接続済みホストを管理するには、このホストを更新してください。",
  loading: "読み込み中...",
  lastOnline: "最終オンライン {{time}}",
  status: {
    connected: "接続済み",
    connecting: "接続中",
    offline: "オフライン",
    outdated: "要更新",
    disabled: "無効",
    error: "エラー",
  },
  empty: {
    title: "接続済みホストはまだありません",
    body: "ホストを追加すると、このデーモンのエージェントが別のワークステーションのエージェントと連携できます。",
  },
  actions: {
    addHost: "ホストを追加",
    addHostHint: "相手ホストの「デバイスをペアリング」画面からペアリングリンクを貼り付けます",
    enabled: "有効",
    enabledHint: "無効にしたホストはエージェントとペアリング済みデバイスに表示されません",
    rename: "名前を変更",
    save: "保存",
    cancel: "キャンセル",
    remove: "削除",
  },
  removeDialog: {
    title: "{{label}} を削除しますか?",
    message:
      "{{label}} のエージェントとワークスペースは動作を続けます。このホストの保存済みキーはこのデーモンから削除されます。",
  },
  add: {
    pairingLink: "ペアリングリンク",
    label: "ラベル",
    labelHint: "設定とエージェントの結果に表示されます",
    continue: "続行",
  },
  compare: {
    hint: "このコードを {{label}} に表示されているコードと比べてください",
    hintNoLabel: "このコードを相手ホストに表示されているコードと比べてください",
    codesMatch: "コードが一致",
  },
  errors: {
    pairingExpired: "ペアリングの期限が切れました",
    resourceLimit: "別のホストを追加する前にホストを削除してください。",
    invalidConnection: "ペアリングリンクが無効です",
  },
  link: {
    groupTitle: "このアプリのホスト",
    button: "リンク",
    offline: "ホストはオフラインです",
    linking: "リンク中...",
    dialogTitle: "{{hostB}} を {{hostA}} にリンクしますか?",
    dialogMessage:
      "{{hostA}} のエージェントと {{hostA}} とペアリング済みのデバイスが {{hostB}} を操作できるようになります。",
    errors: {
      mismatch: "確認コードが一致しませんでした。何もリンクされていません。",
      unreachable: "{{hostA}} から {{hostB}} に接続できません。",
      forbidden: "このデバイスは {{hostB}} でデバイスをペアリングできません",
    },
  },
  views: {
    thisHost: "このホスト",
    showingHosts: "{{total}} 台中 {{shown}} 台のホストを表示",
    showAll: "すべて表示",
    fromHost: "{{host}} から",
    fromAnotherHost: "別のホストから",
  },
};

const ptBR: ConnectedHostsStrings = {
  title: "Hosts conectados",
  noPermission: "Este dispositivo não pode gerenciar hosts neste daemon",
  offline: "Conecte-se a este host para gerenciar os hosts conectados dele.",
  updateHost: "Atualize este host para gerenciar os hosts conectados aqui.",
  loading: "Carregando...",
  lastOnline: "Online pela última vez {{time}}",
  status: {
    connected: "Conectado",
    connecting: "Conectando",
    offline: "Offline",
    outdated: "Desatualizado",
    disabled: "Desativado",
    error: "Erro",
  },
  empty: {
    title: "Nenhum host conectado ainda",
    body: "Adicione um host para que os agentes deste daemon trabalhem com os agentes de outra estação de trabalho.",
  },
  actions: {
    addHost: "Adicionar host",
    addHostHint: "Cole um link de pareamento da tela Parear um dispositivo do outro host",
    enabled: "Ativado",
    enabledHint: "Hosts desativados ficam ocultos para agentes e dispositivos pareados",
    rename: "Renomear",
    save: "Salvar",
    cancel: "Cancelar",
    remove: "Remover",
  },
  removeDialog: {
    title: "Remover {{label}}?",
    message:
      "Agentes e workspaces em {{label}} continuam rodando. A chave salva deste host é apagada deste daemon.",
  },
  add: {
    pairingLink: "Link de pareamento",
    label: "Rótulo",
    labelHint: "Exibido nas Configurações e nos resultados dos agentes",
    continue: "Continuar",
  },
  compare: {
    hint: "Compare este código com o exibido em {{label}}",
    hintNoLabel: "Compare este código com o exibido no outro host",
    codesMatch: "Os códigos conferem",
  },
  errors: {
    pairingExpired: "O pareamento expirou",
    resourceLimit: "Remova um host antes de adicionar outro.",
    invalidConnection: "Link de pareamento inválido",
  },
  link: {
    groupTitle: "Hosts neste app",
    button: "Vincular",
    offline: "O host está offline",
    linking: "Vinculando...",
    dialogTitle: "Vincular {{hostB}} a {{hostA}}?",
    dialogMessage:
      "Agentes em {{hostA}} e dispositivos pareados com {{hostA}} poderão controlar {{hostB}}.",
    errors: {
      mismatch: "Os códigos de verificação não conferiram. Nada foi vinculado.",
      unreachable: "{{hostA}} não consegue alcançar {{hostB}}.",
      forbidden: "Este dispositivo não pode parear dispositivos em {{hostB}}",
    },
  },
  views: {
    thisHost: "Este host",
    showingHosts: "Mostrando {{shown}} de {{total}} hosts",
    showAll: "Mostrar todos",
    fromHost: "De {{host}}",
    fromAnotherHost: "De outro host",
  },
};

const ru: ConnectedHostsStrings = {
  title: "Подключённые хосты",
  noPermission: "Это устройство не может управлять хостами на этом демоне",
  offline: "Подключитесь к этому хосту, чтобы управлять его подключёнными хостами.",
  updateHost: "Обновите этот хост, чтобы управлять подключёнными хостами здесь.",
  loading: "Загрузка...",
  lastOnline: "Был в сети {{time}}",
  status: {
    connected: "Подключён",
    connecting: "Подключение",
    offline: "Не в сети",
    outdated: "Устарел",
    disabled: "Отключён",
    error: "Ошибка",
  },
  empty: {
    title: "Подключённых хостов пока нет",
    body: "Добавьте хост, чтобы агенты этого демона могли работать с агентами на другой рабочей станции.",
  },
  actions: {
    addHost: "Добавить хост",
    addHostHint: "Вставьте ссылку сопряжения с экрана «Сопрячь устройство» другого хоста",
    enabled: "Включён",
    enabledHint: "Отключённые хосты скрыты от агентов и сопряжённых устройств",
    rename: "Переименовать",
    save: "Сохранить",
    cancel: "Отмена",
    remove: "Удалить",
  },
  removeDialog: {
    title: "Удалить {{label}}?",
    message:
      "Агенты и рабочие пространства на {{label}} продолжат работу. Сохранённый ключ этого хоста удаляется с этого демона.",
  },
  add: {
    pairingLink: "Ссылка сопряжения",
    label: "Название",
    labelHint: "Показывается в настройках и в результатах агентов",
    continue: "Продолжить",
  },
  compare: {
    hint: "Сравните этот код с кодом на {{label}}",
    hintNoLabel: "Сравните этот код с кодом на другом хосте",
    codesMatch: "Коды совпадают",
  },
  errors: {
    pairingExpired: "Срок сопряжения истёк",
    resourceLimit: "Удалите хост, прежде чем добавить другой.",
    invalidConnection: "Неверная ссылка сопряжения",
  },
  link: {
    groupTitle: "Хосты в этом приложении",
    button: "Связать",
    offline: "Хост не в сети",
    linking: "Связывание...",
    dialogTitle: "Связать {{hostB}} с {{hostA}}?",
    dialogMessage:
      "Агенты на {{hostA}} и устройства, сопряжённые с {{hostA}}, смогут управлять {{hostB}}.",
    errors: {
      mismatch: "Коды подтверждения не совпали. Ничего не связано.",
      unreachable: "{{hostA}} не может подключиться к {{hostB}}.",
      forbidden: "Это устройство не может сопрягать устройства на {{hostB}}",
    },
  },
  views: {
    thisHost: "Этот хост",
    showingHosts: "Показано хостов: {{shown}} из {{total}}",
    showAll: "Показать все",
    fromHost: "С {{host}}",
    fromAnotherHost: "С другого хоста",
  },
};

const zhCN: ConnectedHostsStrings = {
  title: "已连接的主机",
  noPermission: "此设备无法管理此守护进程上的主机",
  offline: "连接到此主机以管理其已连接的主机。",
  updateHost: "更新此主机后即可在这里管理已连接的主机。",
  loading: "正在加载...",
  lastOnline: "上次在线 {{time}}",
  status: {
    connected: "已连接",
    connecting: "正在连接",
    offline: "离线",
    outdated: "需要更新",
    disabled: "已停用",
    error: "错误",
  },
  empty: {
    title: "还没有已连接的主机",
    body: "添加主机后，此守护进程上的智能体就能与另一台工作站上的智能体协作。",
  },
  actions: {
    addHost: "添加主机",
    addHostHint: "粘贴另一台主机“配对设备”页面中的配对链接",
    enabled: "已启用",
    enabledHint: "已停用的主机对智能体和已配对设备隐藏",
    rename: "重命名",
    save: "保存",
    cancel: "取消",
    remove: "移除",
  },
  removeDialog: {
    title: "移除 {{label}}？",
    message: "{{label}} 上的智能体和工作区会继续运行。此主机保存的密钥会从此守护进程中删除。",
  },
  add: {
    pairingLink: "配对链接",
    label: "标签",
    labelHint: "显示在设置和智能体结果中",
    continue: "继续",
  },
  compare: {
    hint: "将此代码与 {{label}} 上显示的代码进行比对",
    hintNoLabel: "将此代码与另一台主机上显示的代码进行比对",
    codesMatch: "代码一致",
  },
  errors: {
    pairingExpired: "配对已过期",
    resourceLimit: "请先移除一台主机再添加新的主机。",
    invalidConnection: "配对链接无效",
  },
  link: {
    groupTitle: "此应用中的主机",
    button: "关联",
    offline: "主机离线",
    linking: "正在关联...",
    dialogTitle: "将 {{hostB}} 关联到 {{hostA}}？",
    dialogMessage: "{{hostA}} 上的智能体和与 {{hostA}} 配对的设备将能够控制 {{hostB}}。",
    errors: {
      mismatch: "验证码不一致。未关联任何内容。",
      unreachable: "{{hostA}} 无法连接到 {{hostB}}。",
      forbidden: "此设备无法在 {{hostB}} 上配对设备",
    },
  },
  views: {
    thisHost: "此主机",
    showingHosts: "显示 {{shown}}/{{total}} 个主机",
    showAll: "全部显示",
    fromHost: "来自 {{host}}",
    fromAnotherHost: "来自其他主机",
  },
};

const vi: ConnectedHostsStrings = {
  title: "Host đã kết nối",
  noPermission: "Thiết bị này không quản lý được host trên daemon này",
  offline: "Kết nối tới host này để quản lý các host đã kết nối của nó.",
  updateHost: "Cập nhật host này để quản lý host đã kết nối tại đây.",
  loading: "Đang tải...",
  lastOnline: "Trực tuyến lần cuối {{time}}",
  status: {
    connected: "Đã kết nối",
    connecting: "Đang kết nối",
    offline: "Ngoại tuyến",
    outdated: "Cần cập nhật",
    disabled: "Đã tắt",
    error: "Lỗi",
  },
  empty: {
    title: "Chưa có host nào được kết nối",
    body: "Thêm một host để agent trên daemon này làm việc với agent trên một máy trạm khác.",
  },
  actions: {
    addHost: "Thêm host",
    addHostHint: "Dán link pairing từ màn Pair a device của host kia",
    enabled: "Bật",
    enabledHint: "Host đã tắt bị ẩn khỏi agent và thiết bị đã pairing",
    rename: "Đổi tên",
    save: "Lưu",
    cancel: "Huỷ",
    remove: "Gỡ",
  },
  removeDialog: {
    title: "Gỡ {{label}}?",
    message:
      "Agent và workspace trên {{label}} vẫn chạy. Khoá đã lưu của host này bị xoá khỏi daemon này.",
  },
  add: {
    pairingLink: "Link pairing",
    label: "Nhãn",
    labelHint: "Hiện trong Settings và trong kết quả của agent",
    continue: "Tiếp tục",
  },
  compare: {
    hint: "So mã này với mã hiện trên {{label}}",
    hintNoLabel: "So mã này với mã hiện trên host kia",
    codesMatch: "Mã khớp",
  },
  errors: {
    pairingExpired: "Pairing đã hết hạn",
    resourceLimit: "Gỡ một host trước khi thêm host khác.",
    invalidConnection: "Link pairing không hợp lệ",
  },
  link: {
    groupTitle: "Host trong app này",
    button: "Liên kết",
    offline: "Host đang ngoại tuyến",
    linking: "Đang liên kết...",
    dialogTitle: "Liên kết {{hostB}} với {{hostA}}?",
    dialogMessage:
      "Agent trên {{hostA}} và thiết bị đã pairing với {{hostA}} sẽ điều khiển được {{hostB}}.",
    errors: {
      mismatch: "Hai mã xác minh không khớp. Không có gì được liên kết.",
      unreachable: "{{hostA}} không tới được {{hostB}}.",
      forbidden: "Thiết bị này không pairing được thiết bị trên {{hostB}}",
    },
  },
  views: {
    thisHost: "Host này",
    showingHosts: "Đang hiện {{shown}} trên {{total}} host",
    showAll: "Hiện tất cả",
    fromHost: "Từ {{host}}",
    fromAnotherHost: "Từ host khác",
  },
};

const ar: ConnectedHostsStrings = {
  title: "المضيفون المتصلون",
  noPermission: "لا يستطيع هذا الجهاز إدارة المضيفين على هذا الخادم الخفي",
  offline: "اتصل بهذا المضيف لإدارة المضيفين المتصلين به.",
  updateHost: "حدّث هذا المضيف لإدارة المضيفين المتصلين من هنا.",
  loading: "جارٍ التحميل...",
  lastOnline: "آخر اتصال {{time}}",
  status: {
    connected: "متصل",
    connecting: "جارٍ الاتصال",
    offline: "غير متصل",
    outdated: "قديم",
    disabled: "معطّل",
    error: "خطأ",
  },
  empty: {
    title: "لا يوجد مضيفون متصلون بعد",
    body: "أضف مضيفًا ليعمل وكلاء هذا الخادم الخفي مع وكلاء على محطة عمل أخرى.",
  },
  actions: {
    addHost: "إضافة مضيف",
    addHostHint: "الصق رابط إقران من شاشة «إقران جهاز» على المضيف الآخر",
    enabled: "مفعّل",
    enabledHint: "المضيفون المعطّلون مخفيون عن الوكلاء والأجهزة المقترنة",
    rename: "إعادة تسمية",
    save: "حفظ",
    cancel: "إلغاء",
    remove: "إزالة",
  },
  removeDialog: {
    title: "إزالة {{label}}؟",
    message:
      "يستمر تشغيل الوكلاء ومساحات العمل على {{label}}. يُحذف المفتاح المحفوظ لهذا المضيف من هذا الخادم الخفي.",
  },
  add: {
    pairingLink: "رابط الإقران",
    label: "التسمية",
    labelHint: "تظهر في الإعدادات وفي نتائج الوكلاء",
    continue: "متابعة",
  },
  compare: {
    hint: "قارن هذا الرمز بالرمز الظاهر على {{label}}",
    hintNoLabel: "قارن هذا الرمز بالرمز الظاهر على المضيف الآخر",
    codesMatch: "الرمزان متطابقان",
  },
  errors: {
    pairingExpired: "انتهت صلاحية الإقران",
    resourceLimit: "أزل مضيفًا قبل إضافة آخر.",
    invalidConnection: "رابط الإقران غير صالح",
  },
  link: {
    groupTitle: "المضيفون في هذا التطبيق",
    button: "ربط",
    offline: "المضيف غير متصل",
    linking: "جارٍ الربط...",
    dialogTitle: "ربط {{hostB}} بـ {{hostA}}؟",
    dialogMessage:
      "سيتمكن الوكلاء على {{hostA}} والأجهزة المقترنة بـ {{hostA}} من التحكم في {{hostB}}.",
    errors: {
      mismatch: "لم يتطابق رمزا التحقق. لم يُربط أي شيء.",
      unreachable: "لا يستطيع {{hostA}} الوصول إلى {{hostB}}.",
      forbidden: "لا يستطيع هذا الجهاز إقران أجهزة على {{hostB}}",
    },
  },
  views: {
    thisHost: "هذا المضيف",
    showingHosts: "عرض {{shown}} من {{total}} مضيفين",
    showAll: "عرض الكل",
    fromHost: "من {{host}}",
    fromAnotherHost: "من مضيف آخر",
  },
};

export const connectedHostsStrings = { en, es, fr, ja, ptBR, ru, zhCN, vi, ar };
