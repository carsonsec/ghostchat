# GhostChat v1.0.0

Encrypted chat on terminal with up to 4 levels of security. Need **Node.js 18+** (the installer installs it if it is missing).
After installation open a **New Terminal** and type:

```
"open gchat" or "gchat"
```

Repo: https://github.com/carsonsec/ghostchat

---

## Termux (Android)

**from GitHub**
```sh
pkg update -y && pkg install -y nodejs git
git clone https://github.com/carsonsec/ghostchat.git ~/ghostchat
bash ~/ghostchat/install.sh
```

**from ZIP**
```sh
termux-setup-storage
pkg update -y && pkg install -y nodejs unzip
cd ~ && unzip ~/storage/downloads/GhostChatV1.zip
bash ~/ghostchat/install.sh
```

## Kali / Parrot / Ubuntu / Debian

**from GitHub**
```sh
sudo apt update && sudo apt install -y nodejs git
git clone https://github.com/carsonsec/ghostchat.git ~/ghostchat
bash ~/ghostchat/install.sh
```

**from ZIP**
```sh
sudo apt update && sudo apt install -y nodejs unzip
cd ~ && unzip ~/Downloads/GhostChatV1.zip
bash ~/ghostchat/install.sh
```

## Arch / Manjaro

**from GitHub**
```sh
sudo pacman -Sy --noconfirm nodejs npm git
git clone https://github.com/carsonsec/ghostchat.git ~/ghostchat
bash ~/ghostchat/install.sh
```

**from ZIP**
```sh
sudo pacman -Sy --noconfirm nodejs npm unzip
cd ~ && unzip ~/Downloads/GhostChatV1.zip
bash ~/ghostchat/install.sh
```

## macOS

**from GitHub**
```sh
brew install node git
git clone https://github.com/carsonsec/ghostchat.git ~/ghostchat
bash ~/ghostchat/install.sh
```

**from ZIP**
```sh
brew install node
cd ~ && unzip ~/Downloads/GhostChatV1.zip
bash ~/ghostchat/install.sh
```

## Windows (WSL / Ubuntu)

Open Ubuntu from WSL and follow the section **Kali / Parrot / Ubuntu / Debian**.

---

> If you download the ZIP from the button *Code => Download ZIP* on GitHub the folder is called `ghostchat-main`: replace `~/ghostchat` with `~/ghostchat-main` in the commands.

---

## Problem with Node on Temrux? Try this

```sh
pkg install openssl nodejs-lts
```