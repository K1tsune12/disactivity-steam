/** Texts that name Windows, as they read on Linux. Everything else comes from i18n/locales. */
interface LinuxTexts {
    linux: { discordClosed: string }
    settings: {
        tabs: { windows: string }
        windows: Record<"title" | "closeToTrayHint" | "autostart" | "autostartHint" | "autostartError", string>
        sound: { hint: string }
        translucency: { hint: string }
        queue: Record<"startAtLogin" | "startAtLoginHint" | "startAtLoginNeedsAutostart", string>
    }
}

export const LINUX_TEXTS: Record<"en-US" | "es-ES" | "pt-BR" | "zh-CN" | "zh-TW", LinuxTexts> = {
    "en-US": {
        linux: { discordClosed: "Discord is closed. Open it first, then start the game." },
        settings: {
            tabs: { windows: "System" },
            windows: {
                title: "Window",
                closeToTrayHint: "The close button hides the app. To quit, use the tray icon. Where there is no tray, such as Steam's Game Mode, it closes.",
                autostart: "Start with the system",
                autostartHint: "Opens hidden in the tray when you sign in to the desktop. Steam's Game Mode does not use it.",
                autostartError: "Could not change starting with the system",
            },
            sound: { hint: "Built-in sounds, or your own audio file (wav, mp3, ogg, m4a, flac)." },
            translucency: { hint: "Glass shows the desktop behind the window." },
            queue: {
                startAtLogin: "Start the queue when the system opens Disactivity",
                startAtLoginHint: "Starts with the selected list, once Discord is open.",
                startAtLoginNeedsAutostart: 'Turn on "Start with the system" in the System tab.',
            },
        },
    },
    "es-ES": {
        linux: { discordClosed: "Discord está cerrado. Ábrelo primero y luego inicia el juego." },
        settings: {
            tabs: { windows: "Sistema" },
            windows: {
                title: "Ventana",
                closeToTrayHint: "El botón de cerrar oculta la app. Para salir, usa el icono de la bandeja. Donde no hay bandeja, como en el modo Juego de Steam, se cierra.",
                autostart: "Iniciar con el sistema",
                autostartHint: "Se abre oculto en la bandeja al iniciar sesión en el escritorio. El modo Juego de Steam no lo usa.",
                autostartError: "No se pudo cambiar el inicio con el sistema",
            },
            sound: { hint: "Sonidos incluidos o tu propio archivo de audio (wav, mp3, ogg, m4a, flac)." },
            translucency: { hint: "Cristal muestra el escritorio detrás de la ventana." },
            queue: {
                startAtLogin: "Iniciar la cola cuando el sistema abra Disactivity",
                startAtLoginHint: "Empieza por la lista seleccionada, cuando Discord esté abierto.",
                startAtLoginNeedsAutostart: 'Activa "Iniciar con el sistema" en la pestaña Sistema.',
            },
        },
    },
    "pt-BR": {
        linux: { discordClosed: "O Discord está fechado. Abra ele primeiro e depois inicie o jogo." },
        settings: {
            tabs: { windows: "Sistema" },
            windows: {
                title: "Janela",
                closeToTrayHint: "O botão de fechar esconde o app. Para sair, use o ícone da bandeja. Onde não há bandeja, como no Modo Jogo da Steam, ele fecha.",
                autostart: "Iniciar com o sistema",
                autostartHint: "Abre escondido na bandeja quando você entra na área de trabalho. O Modo Jogo da Steam não usa isso.",
                autostartError: "Não foi possível mudar a inicialização com o sistema",
            },
            sound: { hint: "Sons do próprio app ou um arquivo de áudio seu (wav, mp3, ogg, m4a, flac)." },
            translucency: { hint: "Vidro mostra a área de trabalho atrás da janela." },
            queue: {
                startAtLogin: "Iniciar a fila quando o sistema abrir o Disactivity",
                startAtLoginHint: "Começa pela lista selecionada, quando o Discord estiver aberto.",
                startAtLoginNeedsAutostart: 'Ative "Iniciar com o sistema" na aba Sistema.',
            },
        },
    },
    "zh-CN": {
        linux: { discordClosed: "Discord 已关闭。请先打开 Discord，再启动游戏。" },
        settings: {
            tabs: { windows: "系统" },
            windows: {
                title: "窗口",
                closeToTrayHint: "关闭按钮会隐藏应用。要退出，请使用托盘图标。在没有托盘的环境（如 Steam 游戏模式）中，应用会直接关闭。",
                autostart: "随系统启动",
                autostartHint: "登录桌面时，在系统托盘中隐藏启动。Steam 游戏模式不会使用此选项。",
                autostartError: "无法更改随系统启动的设置",
            },
            sound: { hint: "内置声音，或你自己的音频文件（wav、mp3、ogg、m4a、flac）。" },
            translucency: { hint: "“玻璃”会显示窗口后方的桌面。" },
            queue: {
                startAtLogin: "系统打开 Disactivity 时启动队列",
                startAtLoginHint: "Discord 打开后，从所选列表开始。",
                startAtLoginNeedsAutostart: "请先在“系统”选项卡中开启“随系统启动”。",
            },
        },
    },
    "zh-TW": {
        linux: { discordClosed: "Discord 已關閉。請先開啟 Discord，再啟動遊戲。" },
        settings: {
            tabs: { windows: "系統" },
            windows: {
                title: "視窗",
                closeToTrayHint: "關閉按鈕會隱藏應用程式。若要結束，請使用系統匣圖示。在沒有系統匣的環境（例如 Steam 遊戲模式）中，應用程式會直接關閉。",
                autostart: "隨系統啟動",
                autostartHint: "登入桌面時，在系統匣中隱藏啟動。Steam 遊戲模式不會使用此選項。",
                autostartError: "無法變更隨系統啟動的設定",
            },
            sound: { hint: "內建音效，或你自己的音訊檔案（wav、mp3、ogg、m4a、flac）。" },
            translucency: { hint: "「玻璃」會顯示視窗後方的桌面。" },
            queue: {
                startAtLogin: "系統開啟 Disactivity 時啟動佇列",
                startAtLoginHint: "Discord 開啟後，從所選清單開始。",
                startAtLoginNeedsAutostart: "請先在「系統」分頁中開啟「隨系統啟動」。",
            },
        },
    },
}
