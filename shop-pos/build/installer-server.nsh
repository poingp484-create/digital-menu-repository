; Lets billing terminals on the shop network reach ShopPOS Server (TCP 5080, UDP 5081 discovery).
; Only Private and Domain networks are opened; public networks (e.g. a cafe Wi-Fi) stay closed.
!macro customInstall
  nsExec::Exec 'netsh advfirewall firewall delete rule name="ShopPOS Server"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="ShopPOS Server" dir=in action=allow program="$INSTDIR\ShopPOS Server.exe" enable=yes profile=private,domain'
!macroend

!macro customUnInstall
  nsExec::Exec 'netsh advfirewall firewall delete rule name="ShopPOS Server"'
!macroend
