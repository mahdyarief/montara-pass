// Build the same Windows icon from the extension's original PNGs for both CPUs.
package main

import (
	"fmt"
	"image"
	"image/png"
	"log"
	"os"

	"github.com/tc-hib/winres"
	"github.com/tc-hib/winres/version"
)

func check(e error) {
	if e != nil {
		log.Fatal(e)
	}
}

func main() {
	var images []image.Image
	for _, n := range []int{16, 32, 48, 128, 256} {
		f, e := os.Open(fmt.Sprintf("../extension/public/icons/%d.png", n))
		check(e)
		img, e := png.Decode(f)
		check(e)
		check(f.Close())
		images = append(images, img)
	}
	icon, e := winres.NewIconFromImages(images)
	check(e)
	var rs winres.ResourceSet
	check(rs.SetIcon(winres.ID(1), icon))
	rs.SetManifest(winres.AppManifest{UseCommonControlsV6: true, DPIAwareness: winres.DPIPerMonitorV2})
	var info version.Info
	info.Set(version.LangDefault, version.ProductName, "Montara Pass")
	info.Set(version.LangDefault, version.FileDescription, "Montara Pass Desktop Agent")
	rs.SetVersionInfo(info)
	for _, arch := range []winres.Arch{winres.ArchAMD64, winres.ArchARM64} {
		f, e := os.Create("icon_windows_" + string(arch) + ".syso")
		check(e)
		check(rs.WriteObject(f, arch))
		check(f.Close())
	}
}
