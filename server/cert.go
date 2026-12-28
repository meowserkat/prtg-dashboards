package main

import (
	"bytes"
	"context"
	"crypto"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"errors"
	"fmt"
	"log"
	"math/big"
	"net"
	"os"
	"slices"
	"strings"
	"sync/atomic"
	"time"

	"github.com/youmark/pkcs8"
	"software.sslmate.com/src/go-pkcs12"
)

const (
	day       = 24 * time.Hour
	leafLife  = 47 * day
	renewLeft = 7 * day // so it renews on day 40
	rootLife  = 3650 * day
)

type CertKeeper struct {
	store *Store
	cur   atomic.Pointer[tls.Certificate]
}

func newCertKeeper(s *Store) (*CertKeeper, error) {
	k := &CertKeeper{store: s}
	return k, k.Refresh(time.Now())
}

func serial() *big.Int {
	n, _ := rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 127))
	return n
}

// names lists what this computer answers to.
func names() (dns []string, ips []net.IP) {
	dns = []string{"localhost"}
	h, _ := os.Hostname()
	for _, n := range append([]string{h}, fullNames()...) {
		if n = strings.ToLower(strings.TrimSuffix(n, ".")); n != "" && !slices.Contains(dns, n) {
			dns = append(dns, n)
		}
	}
	ips = []net.IP{net.IPv4(127, 0, 0, 1).To4(), net.IPv6loopback}
	addrs, _ := net.InterfaceAddrs()
	for _, a := range addrs {
		if n, ok := a.(*net.IPNet); ok && n.IP.IsGlobalUnicast() {
			ip := n.IP
			if v4 := ip.To4(); v4 != nil {
				ip = v4
			}
			ips = append(ips, ip)
		}
	}
	return
}

func pemCert(der []byte) string {
	return string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}))
}
func sealKey(k any) (string, error) {
	der, err := x509.MarshalPKCS8PrivateKey(k)
	if err != nil {
		return "", err
	}
	return seal(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der}))
}

// makeRoot creates the certificate people can trust once. It can only vouch for
// this computer's own names, so a stolen copy can't be used to fake other sites.
func makeRoot(now time.Time) (pemText, key string, err error) {
	dns, ips := names()
	k, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return
	}
	var nets []*net.IPNet
	for _, ip := range ips {
		nets = append(nets, &net.IPNet{IP: ip, Mask: net.CIDRMask(len(ip)*8, len(ip)*8)})
	}
	t := &x509.Certificate{
		SerialNumber: serial(), Subject: pkix.Name{CommonName: rootPrefix + dns[min(1, len(dns)-1)]},
		NotBefore: now.Add(-time.Hour), NotAfter: now.Add(rootLife),
		IsCA: true, BasicConstraintsValid: true, MaxPathLenZero: true, KeyUsage: x509.KeyUsageCertSign | x509.KeyUsageCRLSign,
		PermittedDNSDomainsCritical: true, PermittedDNSDomains: dns, PermittedIPRanges: nets,
	}
	der, err := x509.CreateCertificate(rand.Reader, t, t, k.Public(), k)
	if err != nil {
		return
	}
	key, err = sealKey(k)
	return pemCert(der), key, err
}

const rootPrefix = "PRTG Dashboards on "

func rootName(c Certs) string {
	root, err := parse(c.RootPEM)
	if err != nil {
		return ""
	}
	return root.Subject.CommonName
}

// ownRoot says whether a saved root certificate is like the ones makeRoot
// makes: limited to this computer's name and single addresses, with its key.
func ownRoot(c Certs) bool {
	root, err := parse(c.RootPEM)
	if err != nil || !strings.HasPrefix(root.Subject.CommonName, rootPrefix) || !root.IsCA || !root.MaxPathLenZero || !root.PermittedDNSDomainsCritical || len(root.PermittedDNSDomains) == 0 || len(root.PermittedIPRanges) == 0 {
		return false
	}
	if _, err := pair(c.RootPEM, c.RootKey); err != nil {
		return false
	}
	mine, _ := names()
	host := func(n string) string { h, _, _ := strings.Cut(n, "."); return h }
	for _, n := range root.PermittedDNSDomains { // the network part of the name can change, as on a laptop
		if !slices.ContainsFunc(mine, func(m string) bool {
			return n == m || strings.Contains(n, ".") && host(n) == host(m) && host(m) != "localhost"
		}) {
			return false
		}
	}
	for _, r := range root.PermittedIPRanges {
		if ones, bits := r.Mask.Size(); ones != bits || bits == 0 {
			return false
		}
	}
	return true
}

// covers says whether a root certificate can vouch for an address. It can't
// after this computer got a new one.
func covers(c Certs, ip net.IP) bool {
	root, err := parse(c.RootPEM)
	return err == nil && (ip == nil || slices.ContainsFunc(root.PermittedIPRanges, func(n *net.IPNet) bool { return n.Contains(ip) }))
}

// mainIP is the address other computers most likely use, or nil. Virtual
// adapters change theirs often, and each new root has to be trusted again.
// shortcut: a changed address on a second network card isn't noticed, compare all of names() if that matters.
func mainIP() net.IP {
	c, err := net.Dial("udp4", "192.0.2.1:9") // only looks up the route, sends nothing
	if err != nil {
		return nil
	}
	defer c.Close()
	return c.LocalAddr().(*net.UDPAddr).IP.To4()
}

func allowed(root *x509.Certificate) (dns []string, ips []net.IP) {
	d, i := names()
	for _, n := range d {
		if slices.Contains(root.PermittedDNSDomains, n) {
			dns = append(dns, n)
		}
	}
	for _, ip := range i {
		if slices.ContainsFunc(root.PermittedIPRanges, func(n *net.IPNet) bool { return n.Contains(ip) }) {
			ips = append(ips, ip)
		}
	}
	return
}

func parse(p string) (*x509.Certificate, error) {
	b, _ := pem.Decode([]byte(p))
	if b == nil {
		return nil, errors.New("no certificate")
	}
	return x509.ParseCertificate(b.Bytes)
}

func pair(pemText, sealed string) (*tls.Certificate, error) {
	key, err := unseal(sealed)
	if err != nil {
		return nil, err
	}
	c, err := tls.X509KeyPair([]byte(pemText), key)
	if err != nil {
		return nil, err
	}
	c.Leaf, err = x509.ParseCertificate(c.Certificate[0])
	return &c, err
}

// Refresh makes, renews or loads whatever certificate should be in use now.
func (k *CertKeeper) Refresh(now time.Time) error {
	c := k.store.Get().Certs
	changed := false
	root, err := parse(c.RootPEM)
	var signer *tls.Certificate
	if err == nil {
		signer, err = pair(c.RootPEM, c.RootKey)
	}
	if err != nil || now.After(root.NotAfter.Add(-leafLife)) {
		if c.RootPEM, c.RootKey, err = makeRoot(now); err != nil {
			return err
		}
		if root, err = parse(c.RootPEM); err != nil {
			return err
		}
		if signer, err = pair(c.RootPEM, c.RootKey); err != nil {
			return err
		}
		c.LeafPEM, changed = "", true
	}
	leaf, err := pair(c.LeafPEM, c.LeafKey)
	if err != nil || now.After(leaf.Leaf.NotAfter.Add(-renewLeft)) || now.Before(leaf.Leaf.NotBefore) {
		dns, ips := allowed(root)
		lk, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
		if err != nil {
			return err
		}
		start := now.Add(-time.Hour) // forgives clocks that run a little slow
		t := &x509.Certificate{
			SerialNumber: serial(), Subject: pkix.Name{CommonName: dns[len(dns)-1]}, DNSNames: dns, IPAddresses: ips,
			NotBefore: start, NotAfter: start.Add(leafLife), BasicConstraintsValid: true,
			KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		}
		der, err := x509.CreateCertificate(rand.Reader, t, root, lk.Public(), signer.PrivateKey)
		if err != nil {
			return err
		}
		c.LeafPEM = pemCert(der)
		if c.LeafKey, err = sealKey(lk); err != nil {
			return err
		}
		if leaf, err = pair(c.LeafPEM, c.LeafKey); err != nil {
			return err
		}
		changed = true
		log.Printf("certificate: issued, valid until %s", t.NotAfter.Format(time.DateOnly))
	}
	if changed {
		err := k.store.Change(func(x *Config) error {
			x.Certs.RootPEM, x.Certs.RootKey, x.Certs.LeafPEM, x.Certs.LeafKey = c.RootPEM, c.RootKey, c.LeafPEM, c.LeafKey
			return nil
		})
		if err != nil {
			return err
		}
	}
	use := leaf
	if c.OwnPEM != "" {
		if own, err := pair(c.OwnPEM, c.OwnKey); err == nil && now.Before(own.Leaf.NotAfter) {
			use = own
		} else {
			log.Print("certificate: the uploaded one has expired or can’t be read, using the self-signed one")
		}
	}
	k.cur.Store(use)
	return nil
}

func (k *CertKeeper) Run(ctx context.Context) {
	t := time.NewTicker(6 * time.Hour)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			if err := k.Refresh(time.Now()); err != nil {
				log.Printf("certificate: renewal failed, will retry: %v", err)
			}
		}
	}
}

func (k *CertKeeper) TLS() *tls.Config {
	return &tls.Config{MinVersion: tls.VersionTLS12, GetCertificate: func(*tls.ClientHelloInfo) (*tls.Certificate, error) { return k.cur.Load(), nil }}
}

type CertInfo struct {
	Own     bool     `json:"own"`
	File    string   `json:"file,omitempty"`
	Names   []string `json:"names"`
	Issuer  string   `json:"issuer"`
	Expires int64    `json:"expires"`
	Renews  int64    `json:"renews,omitempty"`
	Warning string   `json:"warning,omitempty"`
}

func (k *CertKeeper) Info(now time.Time) CertInfo {
	c, l := k.store.Get().Certs, k.cur.Load().Leaf
	i := CertInfo{Names: slices.Clone(l.DNSNames), Issuer: l.Issuer.String(), Expires: l.NotAfter.Unix()}
	for _, ip := range l.IPAddresses {
		i.Names = append(i.Names, ip.String())
	}
	if i.Own = c.OwnPEM != "" && strings.HasPrefix(c.OwnPEM, pemCert(l.Raw)); i.Own {
		i.File = c.OwnFile
		if left := l.NotAfter.Sub(now); left < 30*day {
			i.Warning = fmt.Sprintf("Your certificate expires in %d days. Upload a new one.", int(left/day))
		}
	} else {
		i.Renews = l.NotAfter.Add(-renewLeft).Unix()
		if c.OwnPEM != "" {
			i.Warning = "Your uploaded certificate has expired, so the self-signed one is in use."
		}
	}
	return i
}

// Upload checks a certificate fully before anything changes.
func (k *CertKeeper) Upload(kind, file string, cert, key []byte, password string, now time.Time) error {
	var chain []*x509.Certificate
	var priv any
	var err error
	if kind == "pfx" {
		var leaf *x509.Certificate
		var rest []*x509.Certificate
		if priv, leaf, rest, err = pkcs12.DecodeChain(cert, password); errors.Is(err, pkcs12.ErrIncorrectPassword) {
			return errors.New("The password doesn’t open this file.")
		} else if err != nil {
			return errors.New("This isn’t a PFX file with one certificate and its private key.")
		}
		chain = append([]*x509.Certificate{leaf}, rest...)
	} else {
		for rest := cert; ; {
			var b *pem.Block
			if b, rest = pem.Decode(rest); b == nil {
				break
			} else if b.Type == "CERTIFICATE" {
				c, err := x509.ParseCertificate(b.Bytes)
				if err != nil {
					return errors.New("The certificate file is damaged.")
				}
				chain = append(chain, c)
			}
		}
		if len(chain) == 0 {
			return errors.New("The certificate file has no PEM certificate in it.")
		}
		if priv, err = readKey(key, password); err != nil {
			return err
		}
	}
	s, ok := priv.(crypto.Signer)
	if !ok {
		return errors.New("This kind of private key isn’t supported.")
	}
	matches := func(c *x509.Certificate) bool {
		p, ok := c.PublicKey.(interface{ Equal(crypto.PublicKey) bool })
		return ok && p.Equal(s.Public())
	}
	at := slices.IndexFunc(chain, matches)
	if at < 0 {
		return errors.New("The private key doesn’t belong to this certificate.")
	}
	leaf := chain[at]
	switch {
	case now.After(leaf.NotAfter):
		return fmt.Errorf("This certificate expired on %s.", leaf.NotAfter.Format("Jan 2, 2006"))
	case now.Before(leaf.NotBefore):
		return fmt.Errorf("This certificate isn’t valid until %s.", leaf.NotBefore.Format("Jan 2, 2006"))
	case len(leaf.DNSNames)+len(leaf.IPAddresses) == 0:
		return errors.New("Browsers will refuse this certificate because it has no subject alternative name.")
	case len(leaf.ExtKeyUsage) > 0 && !slices.Contains(leaf.ExtKeyUsage, x509.ExtKeyUsageServerAuth) && !slices.Contains(leaf.ExtKeyUsage, x509.ExtKeyUsageAny):
		return errors.New("This certificate isn’t meant for a web server.")
	}
	var text bytes.Buffer
	text.WriteString(pemCert(leaf.Raw))
	for i, c := range chain {
		if i != at && !bytes.Equal(c.RawIssuer, c.RawSubject) { // browsers have the root already
			text.WriteString(pemCert(c.Raw))
		}
	}
	sealed, err := sealKey(priv)
	if err != nil {
		return errors.New("This kind of private key isn’t supported.")
	}
	if _, err := pair(text.String(), sealed); err != nil {
		return errors.New("The certificate and key don’t work together.")
	}
	file, _ = tidy(file, 200)
	if err := k.store.Change(func(c *Config) error {
		c.Certs.OwnPEM, c.Certs.OwnKey, c.Certs.OwnFile = text.String(), sealed, file
		return nil
	}); err != nil {
		return err
	}
	return k.Refresh(now)
}

func (k *CertKeeper) SelfSigned(now time.Time) error {
	if err := k.store.Change(func(c *Config) error {
		c.Certs.OwnPEM, c.Certs.OwnKey, c.Certs.OwnFile = "", "", ""
		return nil
	}); err != nil {
		return err
	}
	return k.Refresh(now)
}

func readKey(b []byte, password string) (any, error) {
	for {
		var p *pem.Block
		if p, b = pem.Decode(b); p == nil {
			return nil, errors.New("The key file has no PEM private key in it.")
		}
		switch p.Type {
		case "PRIVATE KEY":
			return x509.ParsePKCS8PrivateKey(p.Bytes)
		case "RSA PRIVATE KEY", "EC PRIVATE KEY":
			der := p.Bytes
			if x509.IsEncryptedPEMBlock(p) { //nolint:staticcheck // old, but still what many tools export
				var err error
				if der, err = x509.DecryptPEMBlock(p, []byte(password)); err != nil { //nolint:staticcheck
					return nil, errors.New("The password doesn’t open this key.")
				}
			}
			if p.Type[0] == 'R' {
				return x509.ParsePKCS1PrivateKey(der)
			}
			return x509.ParseECPrivateKey(der)
		case "ENCRYPTED PRIVATE KEY":
			k, err := pkcs8.ParsePKCS8PrivateKey(p.Bytes, []byte(password))
			if err != nil {
				return nil, errors.New("The password doesn’t open this key.")
			}
			return k, nil
		}
	}
}
