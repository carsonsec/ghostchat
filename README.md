# GhostChat v1.0.1

Encrypted chat on terminal with up to 4 levels of security. Need **Node.js 18+** (the installer installs it if it is missing).
After installation open a **New Terminal** and type:

```
ghostchat
```

or

```
gchat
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

## Kali / Parrot / Ubuntu / Debian

**from GitHub**
```sh
sudo apt update && sudo apt install -y nodejs git
git clone https://github.com/carsonsec/ghostchat.git ~/ghostchat
bash ~/ghostchat/install.sh
```

## Arch / Manjaro

**from GitHub**
```sh
sudo pacman -Sy --noconfirm nodejs npm git
git clone https://github.com/carsonsec/ghostchat.git ~/ghostchat
bash ~/ghostchat/install.sh
```

## macOS

**from GitHub**
```sh
brew install node git
git clone https://github.com/carsonsec/ghostchat.git ~/ghostchat
bash ~/ghostchat/install.sh
```

---

## Update

```sh
git -C ~/ghostchat -c core.fileMode=false pull && bash ~/ghostchat/install.sh
```

Then open a **New Terminal**.

---

## Problem with Node on Termux? Try this

```sh
pkg install openssl nodejs-lts
```
